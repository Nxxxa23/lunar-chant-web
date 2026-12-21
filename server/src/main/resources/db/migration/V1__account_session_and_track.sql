CREATE TABLE lunarchant.music_account (
    id bigint IDENTITY(1, 1) NOT NULL CONSTRAINT PK_music_account PRIMARY KEY,
    provider varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    provider_user_id nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    nickname nvarchar(255) NOT NULL,
    avatar_url nvarchar(2048) NULL,
    vip bit NOT NULL CONSTRAINT DF_music_account_vip DEFAULT (0),
    created_at datetime2(3) NOT NULL CONSTRAINT DF_music_account_created_at DEFAULT (SYSUTCDATETIME()),
    updated_at datetime2(3) NOT NULL CONSTRAINT DF_music_account_updated_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_music_account_provider_user UNIQUE (provider, provider_user_id),
    CONSTRAINT CK_music_account_provider CHECK (provider IN ('netease', 'kugou', 'qq'))
);

CREATE TABLE lunarchant.web_session (
    id bigint IDENTITY(1, 1) NOT NULL CONSTRAINT PK_web_session PRIMARY KEY,
    token_hash binary(32) NOT NULL CONSTRAINT UQ_web_session_token_hash UNIQUE,
    active_account_id bigint NULL REFERENCES lunarchant.music_account (id),
    revision bigint NOT NULL CONSTRAINT DF_web_session_revision DEFAULT (0),
    expires_at datetime2(3) NOT NULL,
    revoked_at datetime2(3) NULL,
    created_at datetime2(3) NOT NULL CONSTRAINT DF_web_session_created_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT CK_web_session_revision CHECK (revision >= 0)
);

CREATE TABLE lunarchant.session_account (
    session_id bigint NOT NULL REFERENCES lunarchant.web_session (id),
    account_id bigint NOT NULL REFERENCES lunarchant.music_account (id),
    credential_ciphertext varbinary(max) NOT NULL,
    credential_key_version int NOT NULL,
    updated_at datetime2(3) NOT NULL CONSTRAINT DF_session_account_updated_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_session_account PRIMARY KEY (session_id, account_id),
    CONSTRAINT CK_session_account_key_version CHECK (credential_key_version > 0)
);

CREATE TABLE lunarchant.auth_confirmation (
    attempt_id uniqueidentifier NOT NULL CONSTRAINT PK_auth_confirmation PRIMARY KEY,
    -- The session binds the confirmation to the browser through web_session.token_hash.
    session_id bigint NOT NULL REFERENCES lunarchant.web_session (id),
    account_id bigint NOT NULL REFERENCES lunarchant.music_account (id),
    expires_at datetime2(3) NOT NULL,
    confirmed_at datetime2(3) NOT NULL CONSTRAINT DF_auth_confirmation_confirmed_at DEFAULT (SYSUTCDATETIME())
);

CREATE TABLE lunarchant.track (
    id bigint IDENTITY(1, 1) NOT NULL CONSTRAINT PK_track PRIMARY KEY,
    -- A base64url ID is case-sensitive even in a case-insensitive database.
    public_id varchar(1040) COLLATE Latin1_General_100_BIN2 NOT NULL,
    provider varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    provider_track_key nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    title nvarchar(510) NOT NULL,
    artists_json nvarchar(max) NOT NULL,
    album nvarchar(510) NULL,
    cover_url nvarchar(2048) NULL,
    duration_ms bigint NULL,
    provider_data_json nvarchar(max) NOT NULL CONSTRAINT DF_track_provider_data DEFAULT (N'{}'),
    updated_at datetime2(3) NOT NULL CONSTRAINT DF_track_updated_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_track_public_id UNIQUE NONCLUSTERED (public_id),
    CONSTRAINT UQ_track_provider_key UNIQUE (provider, provider_track_key),
    CONSTRAINT CK_track_provider CHECK (provider IN ('netease', 'kugou', 'qq')),
    CONSTRAINT CK_track_duration CHECK (duration_ms >= 0)
);
