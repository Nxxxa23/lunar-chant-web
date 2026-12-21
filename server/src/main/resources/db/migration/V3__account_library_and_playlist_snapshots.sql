CREATE TABLE lunarchant.playlist_snapshot (
    id bigint IDENTITY(1, 1) NOT NULL CONSTRAINT PK_playlist_snapshot PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES lunarchant.music_account (id),
    provider varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    provider_playlist_id nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    provider_owner_user_id nvarchar(255) NULL,
    global_collection_id nvarchar(255) NULL,
    title nvarchar(510) NOT NULL,
    description nvarchar(max) NOT NULL,
    cover_url nvarchar(2048) NULL,
    sort_order bigint NOT NULL,
    version bigint NOT NULL,
    synced_at datetime2(3) NOT NULL,
    CONSTRAINT UQ_playlist_snapshot_provider_id UNIQUE (account_id, provider_playlist_id),
    CONSTRAINT CK_playlist_snapshot_provider CHECK (provider IN ('netease', 'kugou', 'qq')),
    CONSTRAINT CK_playlist_snapshot_sort_order CHECK (sort_order >= 0),
    CONSTRAINT CK_playlist_snapshot_version CHECK (version > 0)
);

CREATE INDEX IX_playlist_snapshot_account_order
    ON lunarchant.playlist_snapshot (account_id, sort_order, id);

CREATE TABLE lunarchant.playlist_item (
    playlist_id bigint NOT NULL REFERENCES lunarchant.playlist_snapshot (id) ON DELETE CASCADE,
    sort_order bigint NOT NULL,
    track_id bigint NOT NULL REFERENCES lunarchant.track (id),
    provider_entry_id nvarchar(255) NULL,
    origin varchar(6) COLLATE Latin1_General_100_BIN2 NOT NULL,
    CONSTRAINT PK_playlist_item PRIMARY KEY (playlist_id, sort_order),
    CONSTRAINT CK_playlist_item_sort_order CHECK (sort_order >= 0),
    CONSTRAINT CK_playlist_item_origin CHECK (origin IN ('REMOTE', 'LOCAL'))
);

CREATE INDEX IX_playlist_item_playlist_track ON lunarchant.playlist_item (playlist_id, track_id);

CREATE TABLE lunarchant.account_track (
    account_id bigint NOT NULL REFERENCES lunarchant.music_account (id),
    track_id bigint NOT NULL REFERENCES lunarchant.track (id),
    sort_order bigint IDENTITY(1, 1) NOT NULL,
    updated_at datetime2(3) NOT NULL,
    CONSTRAINT PK_account_track PRIMARY KEY (account_id, track_id)
);

CREATE INDEX IX_account_track_account_order ON lunarchant.account_track (account_id, sort_order);

CREATE TABLE lunarchant.account_favorite (
    account_id bigint NOT NULL,
    track_id bigint NOT NULL,
    sort_order bigint IDENTITY(1, 1) NOT NULL,
    CONSTRAINT PK_account_favorite PRIMARY KEY (account_id, track_id),
    CONSTRAINT FK_account_favorite_library FOREIGN KEY (account_id, track_id)
        REFERENCES lunarchant.account_track (account_id, track_id)
);

CREATE INDEX IX_account_favorite_account_order ON lunarchant.account_favorite (account_id, sort_order);
