import { describe, expect, it } from "vitest";
import { checkUndo, isMigrationPath } from "../undoKernel";
import { callArgs, names, sqlLiteral, upOnly } from "../codeMigrations";

const added = (path: string, text: string) => ({ path, status: "added", patch: text.split("\n").map((l) => `+${l}`).join("\n") });
const check = (path: string, text: string) => checkUndo({ files: [added(path, text)], base: "a".repeat(40) });
const kinds = (r: ReturnType<typeof check>) => (r?.findings ?? []).map((f) => `${f.kind}:${f.object}`);

describe("helpers", () => {
  it("reads call arguments with or without brackets", () => {
    expect(callArgs("(a, (b), 'c)') tail", 0)).toBe("a, (b), 'c)'");
    expect(callArgs(" :users, :email,\n  null: false\nnext", 0)).toBe(":users, :email,\n  null: false");
  });
  it("lists plain names and skips hash keys", () => {
    expect(names(`:users, "email", 'x', null: false`)).toEqual(["users", "email", "x"]);
  });
  it("reads a plain SQL string and refuses one built at run time", () => {
    expect(sqlLiteral(`("ALTER TABLE a DROP COLUMN b")`, 0)).toEqual({ sql: "ALTER TABLE a DROP COLUMN b", dynamic: false });
    expect(sqlLiteral("(`DROP TABLE ${name}`)", 0).dynamic).toBe(true);
    expect(sqlLiteral(`("DROP TABLE " + name)`, 0).dynamic).toBe(true);
    expect(sqlLiteral(`(statement)`, 0)).toEqual({ sql: null, dynamic: true });
    expect(sqlLiteral(` <<~SQL\n  DROP TABLE a;\nSQL\n`, 0).sql).toContain("DROP TABLE a");
  });
  it("keeps the way up and blanks the way down without moving lines", () => {
    const t = "def up\n  a\nend\ndef down\n  b\nend";
    const out = upOnly(t, /^def up/m, /^def down/m);
    expect(out).toContain("a"); expect(out).not.toContain("b"); expect(out.split("\n")).toHaveLength(6);
  });
});

describe("migrations written as code", () => {
  it("Rails: reads change, ignores down, and reads change_table blocks", () => {
    const r = check("db/migrate/20260101_x.rb", `class X < ActiveRecord::Migration[7.1]
  def up
    remove_column :users, :legacy_token, :string
    rename_column :users, :name, :full_name
    add_column :users, :plan, :string, null: false
    add_column :users, :note, :text
    change_table :orders do |t|
      t.remove :coupon
    end
    execute "UPDATE users SET plan = 'free'"
  end
  def down
    drop_table :users
  end
end`);
    expect(kinds(r)).toEqual(["destroys:users.legacy_token", "destroys:orders.coupon", "renames:users.name", "rewrites:users", "tightens:users.plan"]);
    expect(r?.verdict).toBe("old_code_breaks");
    expect(r?.files[0]).toMatchObject({ state: "read", readAs: "pattern", framework: "Rails" });
    expect(r?.sentence).toContain("read by pattern");
    expect(r?.findings.find((f) => f.object === "users.legacy_token")?.line).toBe(3);
  });

  it("Rails: an additive migration is never called fully understood", () => {
    const r = check("db/migrate/2_add.rb", "class A < ActiveRecord::Migration[7.1]\n  def change\n    add_column :users, :bio, :text\n    add_index :users, :bio\n  end\nend");
    expect(r?.verdict).toBe("additive");
    expect(r?.sentence).toMatch(/V19 read the migrations; it did not run them\. Migrations written as code are read by pattern/);
    expect(r?.sentence).not.toMatch(/\bsafe\b/i);
  });

  it("Django: RemoveField, AddField without null, RunPython", () => {
    const r = check("app/migrations/0007_x.py", `from django.db import migrations, models
class Migration(migrations.Migration):
    operations = [
        migrations.RemoveField(model_name='order', name='coupon'),
        migrations.AddField(model_name='order', name='region', field=models.CharField(max_length=8, default='us')),
        migrations.AddField(model_name='order', name='memo', field=models.TextField(null=True)),
        migrations.RunPython(forwards, migrations.RunPython.noop),
        migrations.RunSQL("ALTER TABLE app_order DROP COLUMN old_total", "ALTER TABLE app_order ADD COLUMN old_total int"),
    ]`);
    expect(kinds(r)).toEqual(["destroys:order.coupon", "destroys:app_order.old_total", "tightens:order.region", "unknown:null"]);
  });

  it("Alembic: reads upgrade only, alter_column and batch blocks", () => {
    const r = check("alembic/versions/ab12_x.py", `def upgrade():
    op.drop_column('users', 'legacy')
    op.alter_column('users', 'email', existing_type=sa.String(), nullable=False)
    op.alter_column('users', 'nick', new_column_name='handle')
    op.add_column('users', sa.Column('tier', sa.String(), nullable=False))
    with op.batch_alter_table('orders') as batch_op:
        batch_op.drop_column('coupon')
    op.execute(f"DELETE FROM {table}")

def downgrade():
    op.drop_table('users')`);
    expect(kinds(r)).toEqual(["destroys:users.legacy", "destroys:orders.coupon", "renames:users.nick", "tightens:users.email", "tightens:users.tier", "unknown:null"]);
    expect(r?.findings.some((f) => f.why.includes("put together when the migration runs"))).toBe(true);
  });

  it("TypeORM: reads the SQL inside queryRunner.query and skips down", () => {
    const r = check("src/migrations/1700000000000-X.ts", `export class X1700000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(\`ALTER TABLE "user" DROP COLUMN "age"\`);
    await queryRunner.query(\`ALTER TABLE "user" ADD "bio" text\`);
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(\`DROP TABLE "user"\`);
  }
}`);
    expect(kinds(r)).toEqual(["destroys:user.age"]);
    expect(r?.counts.safe).toBe(1);
  });

  it("Knex: drops, renames and required columns in alterTable, not in createTable", () => {
    const r = check("migrations/20260101_x.js", `exports.up = async function (knex) {
  await knex.schema.createTable('teams', (t) => { t.string('name').notNullable(); });
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('legacy');
    t.renameColumn('name', 'full_name');
    t.string('plan').notNullable();
    t.string('tier').notNullable().defaultTo('free');
  });
  await knex.raw('TRUNCATE TABLE sessions');
};
exports.down = async function (knex) { await knex.schema.dropTable('users'); };`);
    expect(kinds(r)).toEqual(["destroys:users.legacy", "destroys:sessions", "renames:users.name", "tightens:users.plan"]);
  });

  it("Sequelize, Laravel, EF Core, Ecto and Go", () => {
    expect(kinds(check("migrations/1-x.js", `module.exports = { up: async (queryInterface, Sequelize) => { await queryInterface.removeColumn('Users', 'age'); await queryInterface.addColumn('Users', 'plan', { type: Sequelize.STRING, allowNull: false }); }, down: async (queryInterface) => { await queryInterface.dropTable('Users'); } };`))).toEqual(["destroys:Users.age", "tightens:Users.plan"]);
    expect(kinds(check("database/migrations/2026_01_01_x.php", `<?php
return new class extends Migration {
    public function up(): void {
        Schema::table('users', function (Blueprint $table) {
            $table->dropColumn('legacy');
            $table->string('plan');
            $table->string('nick')->nullable();
        });
        Schema::dropIfExists('old_logs');
    }
    public function down(): void { Schema::drop('users'); }
};`))).toEqual(["destroys:users.legacy", "destroys:old_logs", "tightens:users.plan"]);
    expect(kinds(check("Migrations/20260101_X.cs", `protected override void Up(MigrationBuilder migrationBuilder) {
  migrationBuilder.DropColumn(name: "Legacy", table: "Users");
  migrationBuilder.AddColumn<string>(name: "Plan", table: "Users", type: "text", nullable: false);
  migrationBuilder.AlterColumn<string>(name: "Email", table: "Users", type: "text", nullable: false, oldClrType: typeof(string), oldType: "text", oldNullable: true);
}
protected override void Down(MigrationBuilder migrationBuilder) { migrationBuilder.DropTable(name: "Users"); }`))).toEqual(["destroys:Users.Legacy", "tightens:Users.Plan", "tightens:Users.Email"]);
    expect(kinds(check("priv/repo/migrations/1_x.exs", `defmodule X do
  def change do
    alter table(:users) do
      remove :legacy
      add :plan, :string, null: false
    end
    drop table(:old)
  end
end`))).toEqual(["destroys:users.legacy", "destroys:old", "tightens:users.plan"]);
    expect(kinds(check("migrations/00002_x.go", "func upX(ctx context.Context, tx *sql.Tx) error {\n\t_, err := tx.ExecContext(ctx, `ALTER TABLE users DROP COLUMN legacy`)\n\treturn err\n}\nfunc downX(ctx context.Context, tx *sql.Tx) error {\n\t_, err := tx.ExecContext(ctx, `DROP TABLE users`)\n\treturn err\n}"))).toEqual(["destroys:users.legacy"]);
  });

  it("Liquibase XML and YAML, leaving rollback blocks out", () => {
    expect(isMigrationPath("db/changelog/db.changelog-1.xml")).toBe(true);
    expect(kinds(check("db/changelog/db.changelog-1.xml", `<databaseChangeLog>
  <changeSet id="1" author="a">
    <dropColumn tableName="users" columnName="legacy"/>
    <addNotNullConstraint tableName="users" columnName="email"/>
    <sql>UPDATE users SET plan = 'free'</sql>
    <rollback><dropTable tableName="users"/></rollback>
  </changeSet>
</databaseChangeLog>`))).toEqual(["destroys:users.legacy", "rewrites:users", "tightens:users.email"]);
    expect(kinds(check("db/changelog/changes.yaml", `databaseChangeLog:
  - changeSet:
      id: 1
      changes:
        - dropTable:
            tableName: old_logs
        - renameColumn:
            tableName: users
            oldColumnName: nick
            newColumnName: handle
      rollback:
        - dropTable:
            tableName: users`))).toEqual(["destroys:old_logs", "renames:users.nick"]);
  });

  it("says not checked for an edited code migration, an unknown form and a file with nothing recognised", () => {
    const edited = checkUndo({ files: [{ path: "db/migrate/1_x.rb", status: "modified", patch: "-  remove_column :a, :b\n+  remove_column :a, :c" }], base: null });
    expect(edited?.files[0]).toMatchObject({ state: "not_checked", edited: true });
    expect(edited?.verdict).toBe("not_checked");
    const empty = check("db/migrate/2_x.rb", "class X < ActiveRecord::Migration[7.1]\n  def change\n    Backfill.new.call\n  end\nend");
    expect(empty?.files[0].state).toBe("not_checked");
    expect(empty?.files[0].note).toContain("recognised no schema change");
    expect(isMigrationPath("Migrations/20260101_X.Designer.cs")).toBe(false);
    expect(isMigrationPath("Migrations/AppDbContextModelSnapshot.cs")).toBe(false);
  });
});
