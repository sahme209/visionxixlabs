-- The 5-minute live truth run prunes readings past 30 days across every workspace.
CREATE INDEX "LiveTruthReading_at_idx" ON "LiveTruthReading"("at");
