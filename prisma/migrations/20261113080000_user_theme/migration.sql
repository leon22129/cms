ALTER TABLE users ADD COLUMN theme varchar(10) NOT NULL DEFAULT 'system';
ALTER TABLE users ADD CONSTRAINT users_theme_check CHECK (theme IN ('system', 'light', 'dark'));
