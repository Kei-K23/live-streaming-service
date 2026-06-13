import { MigrationInterface, QueryRunner } from "typeorm";

export class AddChatAndReactions1781307163612 implements MigrationInterface {
    name = 'AddChatAndReactions1781307163612'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."stream_reaction_counts_type_enum" AS ENUM('HEART', 'LIKE', 'LAUGH', 'WOW', 'CLAP')`);
        await queryRunner.query(`CREATE TABLE "stream_reaction_counts" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, "streamId" uuid NOT NULL, "type" "public"."stream_reaction_counts_type_enum" NOT NULL, "count" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_7a52216cca21e481dd2d6d1e8a0" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_12c18a9ed610b76469a7f8e3f5" ON "stream_reaction_counts" ("deletedAt") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_1ddf190f8c50eafccc69e425ab" ON "stream_reaction_counts" ("streamId", "type") `);
        await queryRunner.query(`CREATE TABLE "chat_messages" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, "streamId" uuid NOT NULL, "senderId" uuid NOT NULL, "body" character varying(500) NOT NULL, CONSTRAINT "PK_40c55ee0e571e268b0d3cd37d10" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_c7906108e0bb323b9569f14aba" ON "chat_messages" ("deletedAt") `);
        await queryRunner.query(`CREATE INDEX "IDX_f98d84bf52fe893c2066bed332" ON "chat_messages" ("streamId") `);
        await queryRunner.query(`CREATE INDEX "IDX_fc6b58e41e9a871dacbe9077de" ON "chat_messages" ("senderId") `);
        await queryRunner.query(`CREATE INDEX "IDX_b5a1b133c59d94c435e7a38a9e" ON "chat_messages" ("streamId", "createdAt") `);
        await queryRunner.query(`ALTER TABLE "stream_reaction_counts" ADD CONSTRAINT "FK_52804a10ba3862fd7b3c604093e" FOREIGN KEY ("streamId") REFERENCES "streams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "FK_f98d84bf52fe893c2066bed332c" FOREIGN KEY ("streamId") REFERENCES "streams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "FK_fc6b58e41e9a871dacbe9077def" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "FK_fc6b58e41e9a871dacbe9077def"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "FK_f98d84bf52fe893c2066bed332c"`);
        await queryRunner.query(`ALTER TABLE "stream_reaction_counts" DROP CONSTRAINT "FK_52804a10ba3862fd7b3c604093e"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_b5a1b133c59d94c435e7a38a9e"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_fc6b58e41e9a871dacbe9077de"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_f98d84bf52fe893c2066bed332"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_c7906108e0bb323b9569f14aba"`);
        await queryRunner.query(`DROP TABLE "chat_messages"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_1ddf190f8c50eafccc69e425ab"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_12c18a9ed610b76469a7f8e3f5"`);
        await queryRunner.query(`DROP TABLE "stream_reaction_counts"`);
        await queryRunner.query(`DROP TYPE "public"."stream_reaction_counts_type_enum"`);
    }

}
