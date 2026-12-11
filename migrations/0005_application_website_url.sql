ALTER TABLE applications ADD COLUMN website_url TEXT
  CHECK (website_url IS NULL OR length(website_url) <= 2048);
