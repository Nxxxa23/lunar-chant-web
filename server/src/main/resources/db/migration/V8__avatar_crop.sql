ALTER TABLE lunarchant.account_profile ADD avatar_original_asset_id uniqueidentifier NULL;
ALTER TABLE lunarchant.account_profile ADD avatar_crop nvarchar(512) NULL;
GO
ALTER TABLE lunarchant.account_profile ADD CONSTRAINT FK_profile_original_avatar
    FOREIGN KEY (account_id, avatar_original_asset_id) REFERENCES lunarchant.asset (account_id, id);
ALTER TABLE lunarchant.account_profile ADD CONSTRAINT CK_profile_crop_source CHECK (
    avatar_crop IS NULL OR (avatar_asset_id IS NOT NULL AND avatar_original_asset_id IS NOT NULL)
);
