CREATE TABLE lunarchant.play_event (
    account_id bigint NOT NULL REFERENCES lunarchant.music_account (id),
    event_id uniqueidentifier NOT NULL,
    track_id bigint NOT NULL REFERENCES lunarchant.track (id),
    played_at datetime2(3) NOT NULL,
    listened_ms bigint NOT NULL,
    counted bit NOT NULL CONSTRAINT DF_play_event_counted DEFAULT (0),
    seq int NOT NULL,
    CONSTRAINT PK_play_event PRIMARY KEY (account_id, event_id),
    CONSTRAINT UQ_play_event_id UNIQUE (event_id),
    CONSTRAINT CK_play_event_listened_ms CHECK (listened_ms >= 0),
    CONSTRAINT CK_play_event_seq CHECK (seq >= 0 AND (seq > 0 OR listened_ms = 0))
);

CREATE INDEX IX_play_event_recent
    ON lunarchant.play_event (account_id, played_at DESC, event_id DESC)
    INCLUDE (track_id);

CREATE INDEX IX_play_event_track_recent
    ON lunarchant.play_event (account_id, track_id, played_at DESC, event_id DESC)
    INCLUDE (listened_ms, counted);
