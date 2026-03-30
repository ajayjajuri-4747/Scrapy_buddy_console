/**
 * Scrapy Buddy backend – Express API + SQLite + cron scheduler.
 * Run: npm run dev (or npm run build && npm start)
 */

import express from 'express';
import cors from 'cors';
import { initDb } from './db';
import { scriptsRouter } from './routes/scripts';
import { executionsRouter } from './routes/executions';
import { batchRunsRouter } from './routes/batchRuns';
import { startScheduler } from './scheduler';

const PORT = Number(process.env.PORT) || 4000;

initDb();

const app = express();
app.use(cors({ origin: true })); // Allow extension and localhost dashboard
app.use(express.json({ limit: '1mb' }));

app.use('/api/scripts', scriptsRouter);
app.use('/api/executions', executionsRouter);
app.use('/api/batch-runs', batchRunsRouter);

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

startScheduler();

app.listen(PORT, () => {
  console.log(`Scrapy Buddy API listening on http://localhost:${PORT}`);
});
