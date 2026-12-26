
CREATE TABLE lunarchant.site_user (
    id bigint IDENTITY(1, 1) NOT NULL CONSTRAINT PK_site_user PRIMARY KEY,
    username varchar(32) NOT NULL,
    username_key varchar(32) COLLATE Latin1_General_100_BIN2 NOT NULL,
    password_hash varchar(512) NOT NULL,
    binding_revision bigint NOT NULL CONSTRAINT DF_site_user_revision DEFAULT (0),
    created_at datetime2(3) NOT NULL CONSTRAINT DF_site_user_created_at DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_site_user_username_key UNIQUE (username_key)
);

ALTER TABLE lunarchant.web_session ADD site_user_id bigint NULL REFERENCES lunarchant.site_user (id);
GO
UPDATE lunarchant.web_session
SET revoked_at = COALESCE(revoked_at, SYSUTCDATETIME()), active_account_id = NULL;
DELETE FROM lunarchant.session_account;
ALTER TABLE lunarchant.web_session ADD CONSTRAINT CK_web_session_site_user
    CHECK (site_user_id IS NOT NULL OR (revoked_at IS NOT NULL AND active_account_id IS NULL));
CREATE INDEX IX_web_session_user_active ON lunarchant.web_session (site_user_id, active_account_id, id)
    INCLUDE (revoked_at, expires_at, revision);

CREATE TABLE lunarchant.platform_binding (
    account_id bigint NOT NULL CONSTRAINT PK_platform_binding PRIMARY KEY REFERENCES lunarchant.music_account (id),
    site_user_id bigint NOT NULL REFERENCES lunarchant.site_user (id),
    authorization_status varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    credential_ciphertext varbinary(max) NULL,
    credential_key_version int NULL,
    credential_version bigint NOT NULL,
    bound_at datetime2(3) NOT NULL,
    updated_at datetime2(3) NOT NULL,
    last_used_at datetime2(3) NULL,
    CONSTRAINT CK_platform_binding_credential CHECK (
        (authorization_status = 'AUTHORIZED' AND credential_ciphertext IS NOT NULL
            AND credential_key_version IS NOT NULL AND credential_key_version > 0)
        OR (authorization_status IN ('REAUTH_REQUIRED', 'UNBOUND')
            AND credential_ciphertext IS NULL AND credential_key_version IS NULL)
    ),
    CONSTRAINT CK_platform_binding_version CHECK (credential_version > 0)
);
CREATE INDEX IX_platform_binding_user_active ON lunarchant.platform_binding
    (site_user_id, authorization_status, last_used_at DESC, account_id);

CREATE TABLE lunarchant.platform_binding_confirmation (
    attempt_id uniqueidentifier NOT NULL CONSTRAINT PK_platform_binding_confirmation PRIMARY KEY,
    site_user_id bigint NOT NULL REFERENCES lunarchant.site_user (id),
    session_id bigint NOT NULL REFERENCES lunarchant.web_session (id),
    account_id bigint NOT NULL REFERENCES lunarchant.platform_binding (account_id),
    session_revision bigint NOT NULL,
    binding_revision bigint NOT NULL,
    credential_version bigint NOT NULL,
    expires_at datetime2(3) NOT NULL
);
CREATE INDEX IX_platform_binding_confirmation_expires ON lunarchant.platform_binding_confirmation (expires_at);

CREATE SEQUENCE lunarchant.session_revision_seq AS bigint
    START WITH 1 INCREMENT BY 1 MAXVALUE 9007199254740991 NO CYCLE;
