import { MigrationInterface, QueryRunner } from "typeorm";

export class AddRecordingToStreams1781426987287 implements MigrationInterface {
    name = 'AddRecordingToStreams1781426987287'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."streams_recordable_enum" AS ENUM('EPHEMERAL', 'RECORDED')`);
        await queryRunner.query(`ALTER TABLE "streams" ADD "recordable" "public"."streams_recordable_enum" NOT NULL DEFAULT 'EPHEMERAL'`);
        await queryRunner.query(`CREATE TYPE "public"."streams_recordingstate_enum" AS ENUM('NONE', 'PROCESSING', 'PUBLISHED', 'UNPUBLISHED', 'FAILED', 'DELETED')`);
        await queryRunner.query(`ALTER TABLE "streams" ADD "recordingState" "public"."streams_recordingstate_enum" NOT NULL DEFAULT 'NONE'`);
        await queryRunner.query(`CREATE INDEX "IDX_df6302513782b91ec6587acac8" ON "streams" ("recordingState") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_df6302513782b91ec6587acac8"`);
        await queryRunner.query(`ALTER TABLE "streams" DROP COLUMN "recordingState"`);
        await queryRunner.query(`DROP TYPE "public"."streams_recordingstate_enum"`);
        await queryRunner.query(`ALTER TABLE "streams" DROP COLUMN "recordable"`);
        await queryRunner.query(`DROP TYPE "public"."streams_recordable_enum"`);
    }

}
