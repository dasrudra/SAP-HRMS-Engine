/**
 * migrations.js - which file in db\ puts each thing in the database.
 * ============================================================================
 *
 * WHY THIS IS A FILE OF ITS OWN.
 *
 * A migration that has not been run does not announce itself. The database
 * is there, it connects, it answers every other question - and then one
 * screen says something like "could not read the objectives", which is
 * true, useless, and indistinguishable from a bug in the code that reads
 * them. The reason is in eas.log, where nobody is looking, in a sentence
 * that names a column and not a file.
 *
 * That has now cost this project two long hunts: one for an attachment
 * table, and one for three columns on obj_plan. Both times the answer was
 * "run the SQL", and both times the screen was incapable of saying so.
 *
 * So the list lives here, where three things read it:
 *
 *   - server.js, at startup, so an incomplete database is named in the
 *     window that started it rather than discovered by a colleague;
 *   - server.js, in fail(), so the screen itself says which file to run;
 *   - deploy-check.js, so the same list is checked ahead of time.
 *
 * ONE LIST, NOT THREE. The previous arrangement had deploy-check holding
 * its own copy, which is how 32-objective-track.sql came to be missing
 * from it - a list nobody else reads is a list nobody notices is stale.
 */

/*
  A TABLE THAT ARRIVED WITH ITS OWN FILE.

  Only files that CREATE something are here. A file that alters data, or
  that adds something nothing yet depends on, has nothing to check for.
*/
const needed = {
  'chat_image': 'db\\21-chat-image.sql',
  'app_setting': 'db\\22-settings.sql',
  'team_photo': 'db\\23-team-photo.sql',
  'leave_tx': 'db\\25-leave.sql',
  'knowledge_file': 'db\\26-knowledge-file.sql',
  'leave_file': 'db\\27-leave-file.sql',
  'learn_file': 'db\\33-learn-file.sql',
  'learn_file_part': 'db\\33-learn-file.sql',
  'leave_el': 'db\\36-roles-and-el.sql',
  'leave_workday': 'db\\35-leave-workday.sql',
  'work_item': 'db\\34-project.sql',
  'work_person': 'db\\34-project.sql',
  'work_step': 'db\\34-project.sql',
  'work_note': 'db\\34-project.sql',
  'work_file': 'db\\34-project.sql',
  'obj_person': 'db\\31-objective-roles.sql',
  'obj_task_owner': 'db\\31-objective-roles.sql'
};

/*
  AND THE COLUMNS THAT ARRIVED WITHOUT A TABLE OF THEIR OWN, which a table
  check cannot see at all. 24, 28, 29, 30 and 32 add columns to tables that
  already existed, so skipping one of those files leaves a database that
  looks complete and fails at the one feature it carries.
*/
const neededColumns = {
  'learn.added_by': 'db\\24-learn-added.sql',
  'account.leave_access': 'db\\25-leave.sql',
  'leave_tx.file_id': 'db\\27-leave-file.sql',
  'leave_tx.undone_at': 'db\\28-leave-undo.sql',
  'account.leave_manage': 'db\\29-leave-manage.sql',
  'knowledge_file.preview_bytes': 'db\\30-knowledge-preview.sql',
  'obj_task.owner_mg': 'db\\31-objective-roles.sql',
  'obj_log.owner_id': 'db\\31-objective-roles.sql',
  'work_item.others': 'db\\37-work-others.sql',
  'obj_plan.tracked_by': 'db\\32-objective-track.sql',
  'obj_plan.source_note': 'db\\32-objective-track.sql',
  'obj_plan.details': 'db\\32-objective-track.sql'
};


/*
  THE TWO POSTGRES CODES THAT MEAN "THAT HAS NOT BEEN CREATED YET".

  Matched on the code and not on the words, because the words are
  translated: a server running in another language says the same thing in
  it, and a sentence match would quietly stop working.
*/
const NO_COLUMN = '42703';
const NO_TABLE = '42P01';


/**
 * The name Postgres could not find, out of its own message.
 *
 * It quotes the name: `column "details" does not exist`. Taking what is
 * between the first pair of quotes is the whole of it. A message with no
 * quotes gives nothing, and the caller falls back to its own sentence.
 */
function nameInError(message) {
  const m = /"([^"]+)"/.exec(String(message || ''));
  return m ? m[1] : '';
}


/**
 * Which migration file would have created the thing this error is about,
 * or '' when the error is not about a missing table or column at all.
 *
 * A COLUMN IS LOOKED UP BY ITS BARE NAME, because that is all Postgres
 * gives: the error says `column "details" does not exist` and never says
 * which table was being read. So `details` matches `obj_plan.details`.
 * Where a bare name appears on two tables that two different files
 * created, nothing is returned rather than the wrong file - a confident
 * wrong answer here is worse than the vague one it replaces.
 */
function fileFor(err) {
  if (!err) return '';
  const code = String(err.code || '');
  const name = nameInError(err.message);
  if (!name) return '';

  if (code === NO_TABLE) return needed[name] || '';

  if (code === NO_COLUMN) {
    const hits = [];
    Object.keys(neededColumns).forEach(function (k) {
      if (k.slice(k.indexOf('.') + 1) === name) {
        if (hits.indexOf(neededColumns[k]) === -1) hits.push(neededColumns[k]);
      }
    });
    return hits.length === 1 ? hits[0] : '';
  }

  return '';
}


/**
 * What to put on the screen when a migration has not been run, or '' when
 * this error is something else.
 *
 * WRITTEN FOR THE PERSON LOOKING AT IT, not for a developer. It names the
 * file and where to run it, because "column does not exist" sends people
 * looking for a bug in the code and the steps send them to pgAdmin.
 */
function sentenceFor(err) {
  const file = fileFor(err);
  if (!file) return '';
  return 'This part of the database has not been set up yet. In pgAdmin, ' +
         'signed in as postgres: Query Tool, Open File, ' + file + ', F5.';
}


module.exports = {
  needed: needed,
  neededColumns: neededColumns,
  nameInError: nameInError,
  fileFor: fileFor,
  sentenceFor: sentenceFor,
  NO_COLUMN: NO_COLUMN,
  NO_TABLE: NO_TABLE
};
