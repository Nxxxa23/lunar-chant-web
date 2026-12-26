-- This release starts on an empty database. Existing deployments keep their original database.
IF EXISTS (SELECT 1 FROM lunarchant.site_user) OR EXISTS (SELECT 1 FROM lunarchant.music_account)
    OR EXISTS (SELECT 1 FROM lunarchant.web_session) OR EXISTS (SELECT 1 FROM lunarchant.track)
    THROW 51000, 'Provision an empty LunarChant database for this release.', 1;
GO
-- SQL Server generated the names of the original inline foreign keys.
DECLARE @ddl nvarchar(max) = N'';
SELECT @ddl = @ddl + N'ALTER TABLE lunarchant.' + QUOTENAME(OBJECT_NAME(parent_object_id))
    + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';'
    + CASE WHEN parent_object_id = OBJECT_ID('lunarchant.web_session') THEN N'' ELSE
      N'ALTER TABLE lunarchant.' + QUOTENAME(OBJECT_NAME(parent_object_id))
      + N' ADD FOREIGN KEY (account_id) REFERENCES lunarchant.site_user (id);' END
FROM sys.foreign_keys
WHERE referenced_object_id = OBJECT_ID('lunarchant.music_account')
    AND SCHEMA_NAME(schema_id) = 'lunarchant'
    AND OBJECT_NAME(parent_object_id) IN ('web_session','account_track','playlist_snapshot','play_event',
        'asset','account_profile','account_settings','playback_state','account_ui_state');
EXEC sys.sp_executesql @ddl;
ALTER TABLE lunarchant.web_session DROP CONSTRAINT CK_web_session_site_user;
DROP INDEX IX_web_session_user_active ON lunarchant.web_session;
ALTER TABLE lunarchant.web_session DROP COLUMN active_account_id;
ALTER TABLE lunarchant.web_session ALTER COLUMN site_user_id bigint NOT NULL;
CREATE INDEX IX_web_session_user ON lunarchant.web_session (site_user_id, id);
DROP TABLE lunarchant.auth_confirmation;
DROP TABLE lunarchant.session_account;
GO
ALTER TABLE lunarchant.site_user ADD storage_key uniqueidentifier NOT NULL DEFAULT NEWID();
ALTER TABLE lunarchant.platform_binding ADD provider varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL;
GO
CREATE UNIQUE INDEX UX_site_user_storage ON lunarchant.site_user (storage_key);
ALTER TABLE lunarchant.music_account ADD CONSTRAINT UQ_account_provider UNIQUE (id, provider);
ALTER TABLE lunarchant.platform_binding ADD CONSTRAINT FK_binding_provider
    FOREIGN KEY (account_id, provider) REFERENCES lunarchant.music_account (id, provider);
CREATE UNIQUE INDEX UX_binding_user_provider ON lunarchant.platform_binding (site_user_id, provider)
    WHERE authorization_status <> 'UNBOUND';
