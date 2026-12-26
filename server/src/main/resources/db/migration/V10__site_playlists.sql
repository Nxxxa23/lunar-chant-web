DROP TABLE lunarchant.playlist_item;
DROP TABLE lunarchant.playlist_snapshot;
CREATE TABLE lunarchant.site_playlist (
    id bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_site_playlist PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES lunarchant.site_user(id),
    provider varchar(16) COLLATE Latin1_General_100_BIN2 NULL,
    provider_playlist_id nvarchar(255) COLLATE Latin1_General_100_BIN2 NULL,
    provider_owner_user_id nvarchar(255) NULL,
    global_collection_id nvarchar(255) NULL,
    title nvarchar(510) COLLATE Latin1_General_100_BIN2 NOT NULL,
    description nvarchar(max) NOT NULL,
    cover_url nvarchar(2048) NULL,
    synced_at datetime2(3) NOT NULL,
    CONSTRAINT CK_site_playlist_source CHECK (
        (provider IS NULL AND provider_playlist_id IS NULL)
        OR (provider IS NOT NULL AND provider IN ('netease','kugou','qq') AND provider_playlist_id IS NOT NULL)
    ),
    CONSTRAINT UQ_site_playlist_title UNIQUE NONCLUSTERED (account_id,title)
);
CREATE INDEX IX_site_playlist_user ON lunarchant.site_playlist(account_id,id);

CREATE TABLE lunarchant.playlist_member (
    id bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_playlist_member PRIMARY KEY,
    playlist_id bigint NOT NULL REFERENCES lunarchant.site_playlist(id) ON DELETE CASCADE,
    sort_order bigint NOT NULL,
    track_id bigint NOT NULL REFERENCES lunarchant.track(id),
    provider_entry_id nvarchar(255) NULL,
    origin varchar(6) NOT NULL,
    CONSTRAINT UQ_playlist_position UNIQUE (playlist_id, sort_order),
    CONSTRAINT CK_member_origin CHECK (origin IN ('REMOTE','LOCAL'))
);

-- Keep the receipt after deletion. Retrying a stale request must never recreate a deleted copy.
CREATE TABLE lunarchant.playlist_import (
    account_id bigint NOT NULL REFERENCES lunarchant.site_user(id),
    request_id uniqueidentifier NOT NULL,
    provider varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    provider_playlist_id nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    playlist_id bigint NOT NULL,
    CONSTRAINT PK_playlist_import PRIMARY KEY (account_id,request_id,provider,provider_playlist_id)
);
ALTER TABLE lunarchant.account_favorite ADD added_at datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME();
