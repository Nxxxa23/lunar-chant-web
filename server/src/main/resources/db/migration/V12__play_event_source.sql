ALTER TABLE lunarchant.play_event ADD source_account_id bigint NOT NULL;
ALTER TABLE lunarchant.play_event ADD source_provider varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL;
ALTER TABLE lunarchant.play_event ADD source_user_id nvarchar(255) NOT NULL;
ALTER TABLE lunarchant.play_event ADD source_name nvarchar(255) NOT NULL;
ALTER TABLE lunarchant.play_event ADD credential_version bigint NOT NULL;
ALTER TABLE lunarchant.play_event ADD threshold_ms int NOT NULL;
GO
ALTER TABLE lunarchant.play_event ADD CONSTRAINT FK_event_source
    FOREIGN KEY (source_account_id, source_provider) REFERENCES lunarchant.music_account (id, provider);
ALTER TABLE lunarchant.play_event ADD CONSTRAINT CK_event_threshold CHECK (threshold_ms BETWEEN 12000 AND 30000);
CREATE INDEX IX_play_event_ranking ON lunarchant.play_event (account_id, source_provider, track_id)
    INCLUDE (counted, listened_ms, played_at);
CREATE INDEX IX_play_event_days ON lunarchant.play_event (account_id, counted, played_at);
