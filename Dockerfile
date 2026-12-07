# Container image for the optional Cloudflare Containers deployment (cloudflare/wrangler.jsonc, README section 2b).
# Render does not use it (render.yaml builds with Node directly). Also runs on any Docker host.
FROM node:22-slim
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY public ./public
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
