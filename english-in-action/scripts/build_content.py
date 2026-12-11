"""Build public/data/*.json from the content/*.py source files.

Run from the english-in-action folder:  python3 scripts/build_content.py
The JSON files are what the game loads. The content/*.py files are the editable source.
You can also edit the JSON files directly; see README.md.
"""
import importlib.util, json, pathlib, random

ROOT = pathlib.Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
OUT = ROOT / "public" / "data"


def load(name):
    spec = importlib.util.spec_from_file_location(name, CONTENT / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


meta = load("meta")
(OUT / "questions").mkdir(parents=True, exist_ok=True)

chapters_out = []
for ch in meta.CHAPTERS:
    entry = {k: v for k, v in ch.items()}
    if ch["status"] == "ready":
        mod = load(ch["id"])
        rng = random.Random(ch["id"])  # deterministic order, so rebuilds give the same files
        counters = {"easy": 0, "medium": 0, "hard": 0}
        qs = []
        for (diff, qtype, topic, prompt, options, explanation, example, extra) in mod.QUESTIONS:
            counters[diff] += 1
            qid = f"{ch['id']}-{diff[0]}{counters[diff]:02d}"
            q = {"id": qid, "chapter": ch["id"], "difficulty": diff, "type": qtype, "topic": topic, "prompt": prompt}
            if "context" in extra:
                q["context"] = extra["context"]
            if qtype == "find_error":
                q["options"] = list(options)
                q["answer"] = extra["answer"]
                q["shuffle"] = False
            else:
                correct = options[0]
                opts = list(options)
                rng.shuffle(opts)
                q["options"] = opts
                q["answer"] = opts.index(correct)
            if "full" in extra:
                q["full"] = extra["full"]
            q["explanation"] = explanation
            q["example"] = example
            qs.append(q)
        (OUT / "questions" / f"{ch['id']}.json").write_text(
            json.dumps({"chapter": ch["id"], "title": ch["title"], "questions": qs}, ensure_ascii=False, indent=1) + "\n",
            encoding="utf-8")
        entry["questionCount"] = len(qs)
        entry["file"] = f"data/questions/{ch['id']}.json"
    chapters_out.append(entry)

(OUT / "chapters.json").write_text(json.dumps({
    "version": 1,
    "topics": meta.TOPICS,
    "types": meta.QUESTION_TYPES,
    "chapters": chapters_out,
}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print("Built", sum(c.get("questionCount", 0) for c in chapters_out), "questions in",
      sum(1 for c in chapters_out if c["status"] == "ready"), "chapters")
