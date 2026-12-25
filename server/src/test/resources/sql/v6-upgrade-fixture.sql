
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF DB_NAME() <> N'lunarchant_v6_upgrade'
    THROW 51000, 'Run this fixture in the isolated lunarchant_v6_upgrade database.', 1;

BEGIN TRANSACTION;
INSERT INTO lunarchant.music_account (provider, provider_user_id, nickname)
VALUES ('netease', N'v5-upgrade-fixture', N'V5 fixture');
DECLARE @account bigint = SCOPE_IDENTITY();

DECLARE @token binary(32) = HASHBYTES('SHA2_256', 'legacy-v5-fixture-token');
INSERT INTO lunarchant.web_session (token_hash, active_account_id, revision, expires_at)
VALUES (@token, @account, 1, DATEADD(day, 1, SYSUTCDATETIME()));
INSERT INTO lunarchant.session_account
    (session_id, account_id, credential_ciphertext, credential_key_version, last_used_revision)
VALUES (SCOPE_IDENTITY(), @account, 0x010203, 1, 1);

INSERT INTO lunarchant.track (public_id, provider, provider_track_key, title, artists_json)
VALUES ('netease:OTAz', 'netease', N'903', N'V5 track', N'[]');
DECLARE @track bigint = SCOPE_IDENTITY();

INSERT INTO lunarchant.playlist_snapshot (account_id, provider, provider_playlist_id, provider_owner_user_id,
    title, description, sort_order, version, synced_at)
VALUES (@account, 'netease', N'v5-playlist', N'v5-upgrade-fixture', N'V5 playlist', N'', 0, 1, SYSUTCDATETIME());
INSERT INTO lunarchant.playlist_item (playlist_id, sort_order, track_id, origin)
VALUES (SCOPE_IDENTITY(), 0, @track, 'REMOTE');

INSERT INTO lunarchant.play_event (account_id, event_id, track_id, played_at, listened_ms, counted, seq)
VALUES (@account, NEWID(), @track, SYSUTCDATETIME(), 30000, 1, 1);

INSERT INTO lunarchant.playback_state (account_id, snapshot_json, version, updated_at)
VALUES (@account, N'{"currentTrack":null,"queue":[],"currentTimeMs":24000,"volume":0.8,"mode":"sequence"}',
    1, SYSUTCDATETIME());

DECLARE @image varbinary(max) = 0x89504E470D0A1A0A0000000D4948445200000001000000010804000000B51C0C020000000B4944415478DA63FCFF1F0003030200EF9A02C50000000049454E44AE426082;
INSERT INTO lunarchant.asset (id, account_id, kind, mime_type, byte_size, content)
VALUES ('9748b7e6-f3da-4616-8a17-de35d0b7c56a', @account, 'background', 'image/png', DATALENGTH(@image), @image);
SELECT @account AS original_account_id;
COMMIT TRANSACTION;
