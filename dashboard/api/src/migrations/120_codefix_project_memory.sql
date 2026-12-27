-- CodeFix remembers each project on its own (its folders, how it starts, its stack), next to the notes about the customer
-- in general. project is the editor's folder name ("vidora - web"); NULL means a note about the customer.
ALTER TABLE codefix_memory ADD COLUMN IF NOT EXISTS project text CHECK (project IS NULL OR length(project) BETWEEN 1 AND 120);
DROP INDEX IF EXISTS codefix_memory_note;
CREATE UNIQUE INDEX IF NOT EXISTS codefix_memory_note_project ON codefix_memory (customer_id, coalesce(project, ''), lower(note));
