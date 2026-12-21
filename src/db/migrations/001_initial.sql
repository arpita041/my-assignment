CREATE TABLE owners (
  id uuid PRIMARY KEY,
  name text NOT NULL CONSTRAINT owners_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  email text NOT NULL CONSTRAINT owners_email_check CHECK (
    email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 254
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX owners_email_unique ON owners (lower(email));
CREATE INDEX owners_list_idx ON owners (created_at DESC, id DESC);

CREATE TABLE work_orders (
  id uuid PRIMARY KEY,
  owner_id uuid CONSTRAINT work_orders_owner_fk REFERENCES owners(id) ON DELETE RESTRICT,
  title text NOT NULL CONSTRAINT work_orders_title_check CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL CONSTRAINT work_orders_description_check CHECK (char_length(btrim(description)) BETWEEN 1 AND 5000),
  priority text NOT NULL CONSTRAINT work_orders_priority_check CHECK (priority IN ('low', 'medium', 'high')),
  status text NOT NULL DEFAULT 'open' CONSTRAINT work_orders_status_check CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
  status_version integer NOT NULL DEFAULT 0 CONSTRAINT work_orders_version_check CHECK (status_version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_orders_timestamps_check CHECK (updated_at >= created_at)
);
CREATE INDEX work_orders_list_idx ON work_orders (created_at DESC, id DESC);
CREATE INDEX work_orders_owner_list_idx ON work_orders (owner_id, created_at DESC, id DESC);

CREATE TABLE work_order_status_history (
  id uuid PRIMARY KEY,
  work_order_id uuid NOT NULL REFERENCES work_orders(id) ON DELETE RESTRICT,
  version integer NOT NULL,
  from_status text,
  to_status text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT work_order_history_version_unique UNIQUE (work_order_id, version),
  CONSTRAINT work_order_history_transition_check CHECK (
    (version = 0 AND from_status IS NULL AND to_status = 'open') OR
    (version > 0 AND from_status IS NOT NULL AND (
      (from_status = 'open' AND to_status IN ('in_progress', 'cancelled')) OR
      (from_status = 'in_progress' AND to_status IN ('completed', 'cancelled'))
    ))
  )
);
