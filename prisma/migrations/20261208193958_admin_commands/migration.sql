-- CreateEnum
CREATE TYPE "AdminCommandType" AS ENUM ('CHANGE_PRODUCT_PRICE', 'ADJUST_STOCK', 'SET_PRODUCT_ACTIVE', 'CANCEL_ORDER', 'CHANGE_ORDER_STATUS');

-- CreateEnum
CREATE TYPE "AdminCommandStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "command_history" (
    "id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "actor_id" UUID NOT NULL,
    "type" "AdminCommandType" NOT NULL,
    "params" JSONB NOT NULL,
    "reversible" BOOLEAN NOT NULL,
    "status" "AdminCommandStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "undo_state" JSONB,
    "error_code" TEXT,
    "error_message" TEXT,
    "executed_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),
    "undone_at" TIMESTAMP(3),
    "undone_by" UUID,
    "undo_result" JSONB,

    CONSTRAINT "command_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "command_history_seq_key" ON "command_history"("seq");

-- Reguli de integritate pe care Prisma nu le poate exprima in schema.
-- O comanda esuata are codul erorii; una reusita nu.
ALTER TABLE "command_history" ADD CONSTRAINT "command_history_error_when_failed" CHECK (
    ("status" = 'FAILED') = ("error_code" IS NOT NULL)
);
-- Doar o comanda reusita si reversibila poate fi anulata, iar anularea are autor si moment.
ALTER TABLE "command_history" ADD CONSTRAINT "command_history_undo_rules" CHECK (
    "undone_at" IS NULL
    OR ("status" = 'SUCCEEDED' AND "reversible" AND "undone_by" IS NOT NULL)
);
