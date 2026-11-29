-- Campus Barta: curriculum metadata, moderated resources, notices and CR announcements.
-- Apply only after explicit Production migration approval.
CREATE TABLE study_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id uuid NOT NULL REFERENCES users(id),
  department_id uuid NOT NULL REFERENCES departments(id),
  course_id uuid REFERENCES courses(id),
  semester_no int CHECK (semester_no BETWEEN 1 AND 8),
  batch text,
  section text,
  resource_type text NOT NULL CHECK (resource_type IN ('question_paper','lecture_note','slide','lab_manual','assignment','reference')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 180),
  description text,
  academic_year text,
  exam_type text,
  file_url text,
  reference_url text,
  file_name text,
  mime_type text,
  file_size_bytes bigint CHECK (file_size_bytes IS NULL OR file_size_bytes BETWEEN 1 AND 20971520),
  content_hash text,
  permission_confirmed boolean NOT NULL DEFAULT false CHECK (permission_confirmed = true),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (file_url IS NOT NULL OR reference_url IS NOT NULL),
  CHECK (reference_url IS NULL OR reference_url ~ '^https?://')
);
CREATE INDEX study_resources_browse_idx
  ON study_resources (status, department_id, semester_no, course_id, resource_type, created_at DESC);
CREATE UNIQUE INDEX study_resources_content_hash_idx
  ON study_resources (content_hash)
  WHERE content_hash IS NOT NULL AND status <> 'rejected';

CREATE TABLE study_resource_bookmarks (
  resource_id uuid NOT NULL REFERENCES study_resources(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (resource_id, user_id)
);
CREATE TABLE study_resource_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES study_resources(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 500),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (resource_id, reporter_id)
);

CREATE TABLE official_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 180),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 10000),
  category text NOT NULL CHECK (category IN ('academic','exam','admission','general')),
  department_id uuid REFERENCES departments(id),
  batch text,
  attachment_url text,
  attachment_name text,
  pinned boolean NOT NULL DEFAULT false,
  published_by uuid NOT NULL REFERENCES users(id),
  published_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX official_notices_target_idx
  ON official_notices (published_at DESC, department_id, batch);

CREATE TABLE special_user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('cr')),
  department_id uuid REFERENCES departments(id),
  batch text NOT NULL,
  section text NOT NULL,
  assigned_by uuid NOT NULL REFERENCES users(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role, batch, section)
);

CREATE TABLE class_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users(id),
  department_id uuid NOT NULL REFERENCES departments(id),
  batch text NOT NULL,
  section text NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 120),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  announcement_type text NOT NULL CHECK (announcement_type IN ('class_cancelled','quiz','assignment','deadline','room_change','general')),
  attachment_url text,
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX class_announcements_target_idx
  ON class_announcements (department_id, batch, section, status, created_at DESC);

CREATE TABLE class_announcement_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  announcement_id uuid NOT NULL REFERENCES class_announcements(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (announcement_id, reporter_id)
);

-- Curriculum uses the existing courses table. These indexes support semester catalog browsing.
CREATE INDEX IF NOT EXISTS courses_curriculum_idx
  ON courses (department_id, semester_no, code);

-- These tables are accessed through the trusted backend API only.
ALTER TABLE study_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_resource_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_resource_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE official_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE special_user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_announcement_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE study_resources, study_resource_bookmarks, study_resource_reports, official_notices, special_user_roles, class_announcements, class_announcement_reports FROM PUBLIC, anon, authenticated;
