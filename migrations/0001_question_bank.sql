CREATE TABLE IF NOT EXISTS exam_origin (
    id INTEGER PRIMARY KEY,
    exam_key TEXT NOT NULL UNIQUE,
    exam_year INTEGER NOT NULL CHECK (exam_year BETWEEN 1900 AND 9999),
    organization_name TEXT NOT NULL CHECK (length(trim(organization_name)) > 0),
    exam_title TEXT NOT NULL CHECK (length(trim(exam_title)) > 0),
    exam_date TEXT CHECK (
        exam_date IS NULL OR (date(exam_date, '+0 days') IS NOT NULL
        AND exam_date = date(exam_date, '+0 days')
        AND substr(exam_date, 1, 4) = CAST(exam_year AS TEXT))
    ),
    source_url TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS question (
    id INTEGER PRIMARY KEY,
    question_hash TEXT NOT NULL UNIQUE CHECK (
        length(question_hash) = 64 AND question_hash NOT GLOB '*[^0-9a-f]*'
    ),
    question_type TEXT NOT NULL CHECK (question_type IN ('mcq', 'written')),
    prompt TEXT NOT NULL CHECK (length(trim(prompt)) > 0),
    options_json TEXT,
    answer TEXT NOT NULL CHECK (length(trim(answer)) > 0),
    explanation TEXT NOT NULL CHECK (length(trim(explanation)) > 0),
    answer_origin TEXT NOT NULL CHECK (answer_origin IN ('published', 'worked')),
    answer_source_url TEXT,
    CHECK (answer_origin <> 'published' OR answer_source_url IS NOT NULL),
    CHECK (
        (question_type = 'written' AND options_json IS NULL)
        OR (question_type = 'mcq' AND options_json IS NOT NULL
            AND json_type(options_json) = 'array' AND json_array_length(options_json) >= 2)
    )
) STRICT;

CREATE TABLE IF NOT EXISTS question_exam_origin (
    question_id INTEGER NOT NULL REFERENCES question(id),
    exam_origin_id INTEGER NOT NULL REFERENCES exam_origin(id),
    source_url TEXT NOT NULL,
    source_locator TEXT NOT NULL CHECK (length(trim(source_locator)) > 0),
    PRIMARY KEY (question_id, exam_origin_id)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_question_exam_origin_exam
    ON question_exam_origin(exam_origin_id, question_id);
CREATE INDEX IF NOT EXISTS ix_question_type ON question(question_type);
CREATE INDEX IF NOT EXISTS ix_exam_origin_year ON exam_origin(exam_year);

CREATE TABLE IF NOT EXISTS question_unattributed_source (
    question_id INTEGER NOT NULL REFERENCES question(id),
    source_url TEXT NOT NULL,
    source_locator TEXT NOT NULL CHECK (length(trim(source_locator)) > 0),
    PRIMARY KEY (question_id, source_url, source_locator)
) STRICT;

CREATE VIEW IF NOT EXISTS question_exam_attribution AS
SELECT q.id AS question_id, COALESCE(e.exam_key, 'unknown') AS exam_key,
       e.id AS exam_origin_id, e.exam_year, e.organization_name, e.exam_title, e.exam_date
FROM question AS q
LEFT JOIN question_exam_origin AS m ON m.question_id = q.id
LEFT JOIN exam_origin AS e ON e.id = m.exam_origin_id;

CREATE TABLE IF NOT EXISTS question_exam_source (
    question_id INTEGER NOT NULL,
    exam_origin_id INTEGER NOT NULL,
    source_url TEXT NOT NULL,
    source_locator TEXT NOT NULL CHECK (length(trim(source_locator)) > 0),
    PRIMARY KEY (question_id, exam_origin_id, source_url, source_locator),
    FOREIGN KEY (question_id, exam_origin_id)
        REFERENCES question_exam_origin(question_id, exam_origin_id)
) STRICT;

INSERT INTO question_exam_source (question_id, exam_origin_id, source_url, source_locator)
SELECT question_id, exam_origin_id, source_url, source_locator
FROM question_exam_origin
WHERE true
ON CONFLICT (question_id, exam_origin_id, source_url, source_locator) DO NOTHING;

CREATE TABLE IF NOT EXISTS topic (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE CHECK (
        length(slug) > 0 AND slug NOT GLOB '*[^a-z0-9-]*'
    ),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0)
) STRICT;

CREATE TABLE IF NOT EXISTS question_topic (
    question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
    topic_id INTEGER NOT NULL REFERENCES topic(id),
    PRIMARY KEY (question_id, topic_id)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_question_topic_topic
    ON question_topic(topic_id, question_id);

INSERT INTO topic (slug, name) VALUES
    ('ai-machine-learning', 'Artificial Intelligence and Machine Learning'),
    ('application-layer', 'OSI Application Layer'),
    ('bangla', 'Bangla Language and Literature'),
    ('cloud-and-virtualization', 'Cloud Computing and Virtualization'),
    ('compiler-design', 'Compiler Design'),
    ('computer-architecture', 'Computer Architecture and Hardware'),
    ('computer-network', 'Computer Networks'),
    ('computing-fundamentals', 'Computing Fundamentals and Applications'),
    ('cybersecurity', 'Cybersecurity'),
    ('data-communication', 'Data Communication'),
    ('data-engineering', 'Data Engineering and Analytics'),
    ('data-link-layer', 'OSI Data Link Layer'),
    ('data-structures-algorithms', 'Data Structures and Algorithms'),
    ('dbms', 'Database Management Systems (DBMS)'),
    ('digital-logic', 'Digital Logic and Number Systems'),
    ('electronics', 'Electronics and Electrical Circuits'),
    ('english', 'English Language and Writing'),
    ('financial-technology', 'Financial Technology'),
    ('general-knowledge', 'General Knowledge'),
    ('mathematics', 'Mathematics and Logical Reasoning'),
    ('memory-management', 'Memory Management (Operating Systems)'),
    ('network-layer', 'OSI Network Layer'),
    ('network-protocols', 'Network Protocols and Standards'),
    ('oop', 'Object-Oriented Programming'),
    ('operating-systems', 'Operating Systems'),
    ('physical-layer', 'OSI Physical Layer'),
    ('presentation-layer', 'OSI Presentation Layer'),
    ('programming', 'Programming'),
    ('session-layer', 'OSI Session Layer'),
    ('software-engineering', 'Software Engineering'),
    ('theory-of-computation', 'Theory of Computation'),
    ('transmission-media', 'Transmission Media'),
    ('transport-layer', 'OSI Transport Layer'),
    ('web-technologies', 'Web Technologies'),
    ('wi-fi', 'Wi-Fi'),
    ('ip-addressing-subnetting', 'IP Addressing and Subnetting'),
    ('routing-and-switching', 'Routing and Switching'),
    ('network-topology', 'Network Topology'),
    ('cpu-scheduling', 'CPU Scheduling'),
    ('processes-and-threads', 'Processes and Threads'),
    ('deadlock', 'Deadlock'),
    ('virtual-memory', 'Virtual Memory'),
    ('page-replacement', 'Page Replacement'),
    ('cache-replacement', 'Cache Replacement'),
    ('raid', 'RAID'),
    ('software-testing', 'Software Testing'),
    ('sdlc', 'Software Development Life Cycle'),
    ('software-design', 'Software Design'),
    ('requirements-engineering', 'Requirements Engineering'),
    ('software-project-management', 'Software Project Management'),
    ('agile-scrum', 'Agile and Scrum'),
    ('ai-foundations', 'AI Foundations'),
    ('machine-learning', 'Machine Learning'),
    ('deep-learning', 'Deep Learning'),
    ('natural-language-processing', 'Natural Language Processing'),
    ('reinforcement-learning', 'Reinforcement Learning'),
    ('ai-search', 'AI Search'),
    ('generative-ai', 'Generative AI'),
    ('cloud-service-models', 'Cloud Service Models'),
    ('cloud-characteristics', 'Cloud Computing Characteristics'),
    ('cloud-storage', 'Cloud Storage'),
    ('sql', 'SQL'),
    ('database-normalization', 'Database Normalization'),
    ('database-design', 'Database Design and Keys'),
    ('database-transactions', 'Database Transactions and Recovery'),
    ('database-indexing', 'Database Indexing'),
    ('cpu-organization', 'CPU Organization'),
    ('instruction-pipelining', 'Instruction Pipelining'),
    ('memory-hierarchy', 'Memory Hierarchy'),
    ('cache-memory', 'Cache Memory'),
    ('instruction-set-architecture', 'Instruction Set Architecture'),
    ('microprocessors', 'Microprocessors'),
    ('cpu-performance', 'CPU Performance'),
    ('html', 'HTML'),
    ('css', 'CSS'),
    ('javascript', 'JavaScript'),
    ('http', 'HTTP and HTTPS'),
    ('web-apis', 'Web APIs and Data Formats'),
    ('server-side-web', 'Server-Side Web Development'),
    ('arithmetic', 'Arithmetic'),
    ('algebra', 'Algebra'),
    ('geometry-and-mensuration', 'Geometry and Mensuration'),
    ('percentages-and-interest', 'Percentages, Profit and Interest'),
    ('work-and-rates', 'Work, Speed and Rates'),
    ('discrete-mathematics', 'Discrete Mathematics'),
    ('linux', 'Linux and Unix'),
    ('linux-commands', 'Linux Commands'),
    ('linux-file-permissions', 'Linux File Permissions'),
    ('prefix-postfix', 'Prefix and Postfix Expressions'),
    ('binary-search-tree', 'Binary Search Tree (BST)')
ON CONFLICT (slug) DO NOTHING;
