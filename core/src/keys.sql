-- Keys for services outside, which a person gave an add-on. Each goes only to the site it was given for.
CREATE TABLE keys (
    add_on TEXT NOT NULL,
    name   TEXT NOT NULL,
    site   TEXT NOT NULL,
    value  TEXT NOT NULL,
    PRIMARY KEY (add_on, name)
);
