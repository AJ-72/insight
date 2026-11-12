// Attachments (stored in the database so they are backed up with everything else).
import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import { requireAuth } from '../lib/auth.js';
import { bad, forbidden, notFound } from '../lib/errors.js';
import { canAccessEntity } from '../lib/access.js';
import { loadTask } from '../services/tasks.js';
import { audit } from '../lib/audit.js';

const ALLOWED = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain', '.csv': 'text/csv',
};
const TYPES = ['task', 'story', 'meeting', 'wfh', 'weekend', 'leave'];
const INLINE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']);

export default function fileRoutes(ctx) {
  const r = Router();
  const { db, cfg } = ctx;
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: cfg.maxUploadBytes, files: 1 } }).single('file');

  r.post('/files/:type/:id', (req, res, next) => upload(req, res, (err) => (err ? next(err.code === 'LIMIT_FILE_SIZE' ? bad(`The file is too large. Maximum size is ${Math.round(cfg.maxUploadBytes / 1048576)} MB.`) : err) : next())), async (req, res) => {
    const { type } = req.params; const eid = Number(req.params.id);
    if (!TYPES.includes(type) || !Number.isInteger(eid)) throw bad('Unknown attachment target.');
    if (!req.file) throw bad('Please choose a file.');
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (!ALLOWED[ext]) throw bad('This file type is not allowed. Use images, PDF, Word, Excel, PowerPoint, text or CSV.');
    if (type === 'task') { const t = await loadTask(ctx, req.user, eid); if (!t.can_update) throw forbidden('You cannot add files to this task.'); }
    else if (!(await canAccessEntity(db, req.user, type, eid))) throw forbidden('You cannot add files here.');
    const name = path.basename(req.file.originalname).replace(/[^\w.\- ()]/g, '_').slice(0, 150);
    const row = await db.one('INSERT INTO attachments(entity_type, entity_id, filename, mime, size, data, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, filename, mime, size, created_at', [type, eid, name, ALLOWED[ext], req.file.size, req.file.buffer, req.user.id]);
    await audit(db, type, eid, 'file_added', req.user.id, { file: name });
    res.status(201).json(row);
  });

  r.get('/files/:id', async (req, res) => {
    const f = await db.one('SELECT * FROM attachments WHERE id = $1', [Number(req.params.id)]);
    if (!f || !(await canAccessEntity(db, req.user, f.entity_type, f.entity_id))) throw notFound('File not found.');
    res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${INLINE.has(f.mime) && req.query.download !== '1' ? 'inline' : 'attachment'}; filename="${f.filename.replace(/"/g, '')}"`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, max-age=300' });
    res.send(Buffer.from(f.data));
  });

  r.delete('/files/:id', async (req, res) => {
    const f = await db.one('SELECT id, entity_type, entity_id, uploaded_by FROM attachments WHERE id = $1', [Number(req.params.id)]);
    if (!f || !(await canAccessEntity(db, req.user, f.entity_type, f.entity_id))) throw notFound('File not found.');
    if (f.uploaded_by !== req.user.id && !req.user.isAll) throw forbidden('Only the person who added the file, or the CEO, can remove it.');
    await db.query('DELETE FROM attachments WHERE id = $1', [f.id]);
    res.json({ ok: true });
  });
  return r;
}
