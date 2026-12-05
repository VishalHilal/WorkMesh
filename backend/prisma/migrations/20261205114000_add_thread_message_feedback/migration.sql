-- AlterTable
ALTER TABLE "thread_messages" ADD COLUMN "feedback" TEXT,
ADD COLUMN "feedbackAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "thread_messages_feedback_idx" ON "thread_messages"("feedback");
