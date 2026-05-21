/**
 * Q-Tracker — MongoDB Bridge Server
 * Deploy to Railway or Render (free tier).
 * Set env var: MONGO_URI = your Atlas connection string
 */

const express = require("express");
const cors = require("cors");
const { MongoClient } = require("mongodb");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3747;

// ─── Security: only accept connections from known origins ────────────────────
// In production the HTML file is served FROM this same server, so origin is self.
// For local dev (file:// or localhost) we allow all. Tighten if needed.
app.use(cors({
  origin: (origin, cb) => cb(null, true),
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type"],
}));
app.use(express.json());

// ─── Connection cache (per URI) ──────────────────────────────────────────────
const clientCache = new Map(); // uri → MongoClient

async function getClient(uri) {
  if (clientCache.has(uri)) {
    const cached = clientCache.get(uri);
    try {
      await cached.db("admin").command({ ping: 1 });
      return cached;
    } catch {
      clientCache.delete(uri);
    }
  }
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 8000,
  });
  await client.connect();
  clientCache.set(uri, client);
  return client;
}

const DB_NAME  = "Q-Tracker";
const SUBJECTS = ["Physics", "Chemistry", "Mathematics"];

// ─── POST /api/connect ───────────────────────────────────────────────────────
app.post("/api/connect", async (req, res) => {
  const { uri } = req.body;
  if (!uri) return res.status(400).json({ error: "No connection string provided." });
  try {
    const client = await getClient(uri);
    const db = client.db(DB_NAME);
    const existing = (await db.listCollections().toArray()).map((c) => c.name);
    for (const subject of SUBJECTS) {
      if (!existing.includes(subject)) await db.createCollection(subject);
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/dates ──────────────────────────────────────────────────────────
app.get("/api/dates", async (req, res) => {
  const { uri } = req.query;
  if (!uri) return res.status(400).json({ error: "Missing uri" });
  try {
    const db = (await getClient(uri)).db(DB_NAME);
    const dateSet = new Set();
    for (const s of SUBJECTS) {
      const docs = await db.collection(s).find({}, { projection: { date: 1 } }).toArray();
      docs.forEach((d) => d.date && dateSet.add(d.date));
    }
    res.json({ dates: Array.from(dateSet).sort((a, b) => b.localeCompare(a)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/day?uri=...&date=YYYY-MM-DD ────────────────────────────────────
app.get("/api/day", async (req, res) => {
  const { uri, date } = req.query;
  if (!uri || !date) return res.status(400).json({ error: "Missing uri or date" });
  try {
    const db = (await getClient(uri)).db(DB_NAME);
    const result = {};
    for (const s of SUBJECTS) {
      result[s] = await db.collection(s).findOne({ date }) || null;
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/save ──────────────────────────────────────────────────────────
app.post("/api/save", async (req, res) => {
  const { uri, subject, date, questions, topics } = req.body;
  if (!SUBJECTS.includes(subject)) return res.status(400).json({ error: "Invalid subject." });
  try {
    const db = (await getClient(uri)).db(DB_NAME);
    await db.collection(subject).updateOne(
      { date },
      {
        $set:         { date, subject, questions: Number(questions) || 0, topics: topics || [], updatedAt: new Date() },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/stats ──────────────────────────────────────────────────────────
app.get("/api/stats", async (req, res) => {
  const { uri } = req.query;
  if (!uri) return res.status(400).json({ error: "Missing uri" });
  try {
    const db = (await getClient(uri)).db(DB_NAME);
    const stats = {};
    for (const s of SUBJECTS) {
      const docs = await db.collection(s).find({}).sort({ date: -1 }).toArray();
      stats[s] = {
        total:    docs.reduce((acc, d) => acc + (d.questions || 0), 0),
        recent:   docs.slice(0, 7).map((d) => ({ date: d.date, questions: d.questions || 0 })),
        docCount: docs.length,
      };
    }
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Health check ────────────────────────────────────────────────────────────
app.get("/health", (_, res) => res.json({ ok: true }));

// ─── Serve index.html — MUST be after all /api routes ────────────────────────
app.use(express.static(path.join(__dirname)));
app.get("*", (_, res) => res.sendFile(path.join(__dirname, "index.html")));

// ─── Start ───────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Q-Tracker server running on port ${PORT}`);
});
