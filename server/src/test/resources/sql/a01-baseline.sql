SET NOCOUNT ON;
SET XACT_ABORT OFF;

IF 'A' COLLATE DATABASE_DEFAULT <> 'a' COLLATE DATABASE_DEFAULT
    THROW 51000, 'Run this check in a case-insensitive test database.', 1;

BEGIN TRANSACTION;
BEGIN TRY
    DECLARE @provider_user_id nvarchar(36) = CONVERT(nvarchar(36), NEWID());
    INSERT INTO lunarchant.music_account (provider, provider_user_id, nickname)
    VALUES ('qq', @provider_user_id, N'验收账号');

    BEGIN TRY
        INSERT INTO lunarchant.music_account (provider, provider_user_id, nickname)
        VALUES ('qq', @provider_user_id, N'重复账号');
        THROW 51001, 'The same platform account was inserted twice.', 1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER() NOT IN (2601, 2627) THROW;
    END CATCH;

    -- 00G and 00a produce MDBH and MDBh. 00G and 00g also test the raw key.
    INSERT INTO lunarchant.track (public_id, provider, provider_track_key, title, artists_json)
    VALUES ('qq:MDBH', 'qq', N'00G', N'曲目一', N'[]'),
           ('qq:MDBh', 'qq', N'00a', N'曲目二', N'[]'),
           ('qq:MDBn', 'qq', N'00g', N'曲目三', N'[]');

    BEGIN TRY
        INSERT INTO lunarchant.track (public_id, provider, provider_track_key, title, artists_json)
        VALUES ('qq:MDBH', 'qq', N'other', N'重复公开标识', N'[]');
        THROW 51002, 'The same public track ID was inserted twice.', 1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER() NOT IN (2601, 2627) THROW;
    END CATCH;

    BEGIN TRY
        INSERT INTO lunarchant.track (public_id, provider, provider_track_key, title, artists_json)
        VALUES ('qq:b3RoZXI', 'qq', N'00G', N'重复平台曲目键', N'[]');
        THROW 51003, 'The same platform track key was inserted twice.', 1;
    END TRY
    BEGIN CATCH
        IF ERROR_NUMBER() NOT IN (2601, 2627) THROW;
    END CATCH;

    ROLLBACK TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;

SELECT SUSER_SNAME() AS login_name, DB_NAME() AS database_name,
       DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS database_collation;
