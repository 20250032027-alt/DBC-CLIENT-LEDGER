# Database changes

| File | What it's for |
|---|---|
| `../schema.sql` | A **new, empty** Supabase project. Makes everything. |
| `../check_database.sql` | Compares the **live** database with what the app needs. Read-only. |
| `002` to `004` | Already run on the live database. Kept as history. |
| `005` to `021` | Never saved in this repo. They were run by hand and the originals are lost. |
| `022_catch_up.sql` | Stands in for 005 to 021. Only adds what's missing. |
| `023_protect_approval.sql` | Stops an account from approving itself. |

## Live database: what to run

1. Run `check_database.sql` in Supabase -> SQL Editor.
2. Any line says **MISSING**? Run `022_catch_up.sql`.
3. It says **NOT PROTECTED**? Run `023_protect_approval.sql`.
4. Run the check again. Every line should start with **ok**.

**OFF**, **OPEN RULE**, **NOT FOUND**, **PUBLIC** or **EXTRA REQUIRED COLUMN** need a look first. Send the result to whoever maintains the code.

## Adding a field later

The app sends every field it has, so the column must exist **before** the code goes live.

1. Add a new numbered file here (next is `024_...sql`) using `add column if not exists`.
2. Add the same column to `schema.sql` and to the list in `check_database.sql`.
3. Run the new file on the live database, then merge the code.

`menu_items` and `pos_sales` are left out on purpose: Point of Sale is switched off and the app skips them.
