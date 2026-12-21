ALTER TABLE lunarchant.session_account ADD last_used_revision bigint NOT NULL
    CONSTRAINT DF_session_account_last_used_revision DEFAULT (0);

ALTER TABLE lunarchant.auth_confirmation ADD session_view_json nvarchar(max) NULL;
