CREATE TABLE lunarchant.asset (
    id uniqueidentifier NOT NULL CONSTRAINT PK_asset PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES lunarchant.music_account (id),
    kind varchar(16) NOT NULL,
    mime_type varchar(32) NOT NULL,
    byte_size int NOT NULL,
    content varbinary(max) NOT NULL,
    created_at datetime2(3) NOT NULL CONSTRAINT DF_asset_created_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_asset_account_id UNIQUE (account_id, id),
    CONSTRAINT CK_asset_kind CHECK (kind IN ('avatar', 'background')),
    CONSTRAINT CK_asset_size CHECK (byte_size > 0 AND byte_size = DATALENGTH(content))
);

CREATE TABLE lunarchant.account_profile (
    account_id bigint NOT NULL CONSTRAINT PK_account_profile PRIMARY KEY REFERENCES lunarchant.music_account (id),
    nickname nvarchar(255) NULL,
    avatar_asset_id uniqueidentifier NULL,
    CONSTRAINT FK_account_profile_avatar FOREIGN KEY (account_id, avatar_asset_id)
        REFERENCES lunarchant.asset (account_id, id)
);

CREATE TABLE lunarchant.playback_state (
    account_id bigint NOT NULL CONSTRAINT PK_playback_state PRIMARY KEY REFERENCES lunarchant.music_account (id),
    snapshot_json nvarchar(max) NOT NULL,
    version bigint NOT NULL,
    updated_at datetime2(3) NOT NULL CONSTRAINT DF_playback_state_updated_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT CK_playback_state_version CHECK (version > 0 AND version <= 9007199254740991)
);

CREATE TABLE lunarchant.account_settings (
    account_id bigint NOT NULL CONSTRAINT PK_account_settings PRIMARY KEY REFERENCES lunarchant.music_account (id),
    snapshot_json nvarchar(max) NOT NULL,
    version bigint NOT NULL,
    updated_at datetime2(3) NOT NULL CONSTRAINT DF_account_settings_updated_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT CK_account_settings_version CHECK (version > 0 AND version <= 9007199254740991)
);

CREATE TABLE lunarchant.account_ui_state (
    account_id bigint NOT NULL CONSTRAINT PK_account_ui_state PRIMARY KEY REFERENCES lunarchant.music_account (id),
    snapshot_json nvarchar(max) NOT NULL,
    version bigint NOT NULL,
    updated_at datetime2(3) NOT NULL CONSTRAINT DF_account_ui_state_updated_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT CK_account_ui_state_version CHECK (version > 0 AND version <= 9007199254740991)
);
