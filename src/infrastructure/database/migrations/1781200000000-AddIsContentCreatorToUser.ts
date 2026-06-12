import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddIsContentCreatorToUser1781200000000 implements MigrationInterface {
  name = 'AddIsContentCreatorToUser1781200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "isContentCreator" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3f500d94974610083b9c7a5d22" ON "users" ("isContentCreator") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3f500d94974610083b9c7a5d22"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "isContentCreator"`,
    );
  }
}
