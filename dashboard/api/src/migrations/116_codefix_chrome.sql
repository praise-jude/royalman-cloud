-- CodeFix for Chrome: conversations started from the Chrome extension are marked 'chrome'.
ALTER TABLE codefix_chats DROP CONSTRAINT IF EXISTS codefix_chats_source_check;
ALTER TABLE codefix_chats ADD CONSTRAINT codefix_chats_source_check CHECK (source IN ('web', 'vscode', 'github', 'chrome'));
