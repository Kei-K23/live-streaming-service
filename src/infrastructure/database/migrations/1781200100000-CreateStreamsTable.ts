import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStreamsTable1781200100000 implements MigrationInterface {
  name = 'CreateStreamsTable1781200100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."streams_state_enum" AS ENUM('CREATED', 'LIVE', 'ENDED')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."streams_visibility_enum" AS ENUM('PUBLIC', 'UNLISTED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "streams" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, "title" character varying NOT NULL, "thumbnailKey" character varying, "state" "public"."streams_state_enum" NOT NULL DEFAULT 'CREATED', "visibility" "public"."streams_visibility_enum" NOT NULL DEFAULT 'PUBLIC', "startedAt" TIMESTAMP WITH TIME ZONE, "endedAt" TIMESTAMP WITH TIME ZONE, "currentViewers" integer NOT NULL DEFAULT '0', "peakViewers" integer NOT NULL DEFAULT '0', "recordingKey" character varying, "broadcasterId" uuid NOT NULL, CONSTRAINT "PK_streams_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_03a8d1de4e1acd993ad2af67cf" ON "streams" ("deletedAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0312e97959d4c568d623786acf" ON "streams" ("state") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_291b9cdcad57e726c87ac180de" ON "streams" ("visibility") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6c16e2d4874159efeba59b7e8a" ON "streams" ("broadcasterId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "streams" ADD CONSTRAINT "FK_6c16e2d4874159efeba59b7e8ad" FOREIGN KEY ("broadcasterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "streams" DROP CONSTRAINT "FK_6c16e2d4874159efeba59b7e8ad"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_6c16e2d4874159efeba59b7e8a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_291b9cdcad57e726c87ac180de"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0312e97959d4c568d623786acf"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_03a8d1de4e1acd993ad2af67cf"`,
    );
    await queryRunner.query(`DROP TABLE "streams"`);
    await queryRunner.query(`DROP TYPE "public"."streams_visibility_enum"`);
    await queryRunner.query(`DROP TYPE "public"."streams_state_enum"`);
  }
}
