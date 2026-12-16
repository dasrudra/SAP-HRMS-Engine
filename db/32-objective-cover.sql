/*
  ===========================================================================
   32 - WHEN SOMEBODY'S ROLES ARE BEING HELD BY SOMEBODY ELSE
  ===========================================================================

  Mahfuzur has resigned. His unique roles are still in the workbook, still
  named against him, and until somebody joins in his place Mosharraf is
  doing them. The instruction was exact:

      "So for now, his roles will be handled by Mosharraf. When Mosharraf
       performs his roles, Mahfuzur's will also be done. I will assign
       Mahfuzur's task after anyone join at his place."

  So this is not a reassignment. The workbook is the record of whose role
  it is, and rewriting it would lose that - and would have to be undone by
  hand the day a replacement starts. A cover sits BESIDE the record: the
  roles stay Mahfuzur's, and one row says who is holding them meanwhile.
  Deleting that row is the whole of handing them back.

  WHAT IT DOES, IN TWO PARTS:

    1. Where both are named on an objective, one press by the person
       covering marks both squares. That is "when Mosharraf performs his
       roles, Mahfuzur's will also be done", and it is the common case -
       on OJT-005 both of them are named.

    2. Where only the absent person is named, the one covering can see it
       and tick it, and the mark goes to the ABSENT person's square. The
       work is recorded where the record says it belongs, with by_id
       naming who actually pressed the button.

  ONE COVER PER ABSENT PERSON, which is why absent_id is the key. Two
  people each half-covering a third is not a thing anybody asked for, and
  a tick would then have no single square to land in.

  AND NO CHAINS. If A is covered by B and B is covered by C, C does not
  inherit A - resolved one hop only. A chain is almost always somebody
  forgetting to delete the first row, and quietly widening who can read
  whose objectives on that guess is the wrong way to be wrong.

  ON DELETE CASCADE ON BOTH SIDES: a cover is meaningless once either
  person is out of the directory, and leaving a dangling one would hand
  somebody's objectives to an id that no longer means anything.
*/

CREATE TABLE IF NOT EXISTS obj_cover (
  absent_id   text PRIMARY KEY
              REFERENCES team (employee_id) ON DELETE CASCADE,
  cover_id    text NOT NULL
              REFERENCES team (employee_id) ON DELETE CASCADE,
  since       date NOT NULL DEFAULT current_date,
  set_by      text NOT NULL DEFAULT '',
  note        text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT obj_cover_not_self CHECK (absent_id <> cover_id)
);

/*
  Read in both directions: "whose roles am I holding" on every page load,
  and "who is holding mine" when the admin screen lists them.
*/
CREATE INDEX IF NOT EXISTS obj_cover_by_cover
  ON obj_cover (cover_id);

COMMENT ON TABLE obj_cover IS
  'Who is holding an absent person''s unique roles. Delete the row to hand them back.';
COMMENT ON COLUMN obj_cover.absent_id IS
  'The person whose roles these are, and who the workbook still names.';
COMMENT ON COLUMN obj_cover.cover_id IS
  'The person doing them meanwhile. Their tick marks the absent person''s square.';
