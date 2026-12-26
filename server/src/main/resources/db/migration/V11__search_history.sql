ALTER TABLE lunarchant.site_user ADD search_revision bigint NOT NULL DEFAULT 0;
CREATE TABLE lunarchant.search_history (
    site_user_id bigint NOT NULL REFERENCES lunarchant.site_user(id),
    keyword nvarchar(100) NOT NULL,
    keyword_key nvarchar(300) COLLATE Latin1_General_100_BIN2 NOT NULL,
    last_used_at datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    sort_order bigint NOT NULL,
    CONSTRAINT PK_search_history PRIMARY KEY (site_user_id, keyword_key),
    CONSTRAINT UQ_search_history_order UNIQUE (site_user_id, sort_order)
);
