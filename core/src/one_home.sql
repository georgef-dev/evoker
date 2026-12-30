-- There was a screen for cards beside the home, or in its place. The home itself can be arranged now, so what a person
-- arranged there becomes a page of theirs, unless they arranged their home already.
CREATE TEMP TABLE carried AS
SELECT person, lower(hex(randomblob(6))) AS id FROM (
    SELECT DISTINCT substr(name, 1, instr(name, '/') - 1) AS person FROM settings
     WHERE (name LIKE 'person:%/canvas.wide' OR name LIKE 'person:%/canvas.phone')
       AND json_valid(value) AND json_array_length(value) > 0
) AS those
 WHERE NOT EXISTS (SELECT 1 FROM settings WHERE name IN (person || '/canvas.wide.home', person || '/canvas.phone.home'))
    OR EXISTS (SELECT 1 FROM settings WHERE name = person || '/screen.home' AND value = 'evoker/cards');
INSERT INTO settings (name, value)
SELECT person || '/pages', json_array(json_object('id', id, 'title', 'Your cards')) FROM carried WHERE true
    ON CONFLICT (name) DO UPDATE SET value = iif(json_valid(value) AND json_type(value) = 'array',
        json_insert(value, '$[#]', json_extract(excluded.value, '$[0]')), excluded.value);
UPDATE settings SET name = name || '.' || (SELECT id FROM carried WHERE person = substr(name, 1, instr(name, '/') - 1))
 WHERE name IN (SELECT person || '/canvas.wide' FROM carried UNION ALL SELECT person || '/canvas.phone' FROM carried);
DROP TABLE carried;
DELETE FROM settings WHERE name LIKE 'person:%/screen.home' AND value = 'evoker/cards';
