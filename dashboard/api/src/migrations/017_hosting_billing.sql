-- Web hosting H2: why an account is suspended ('unpaid' is lifted automatically when the customer renews).
ALTER TABLE hosting_services ADD COLUMN suspend_reason text;
