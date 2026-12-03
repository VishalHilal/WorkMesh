-- CreateTable
CREATE TABLE "workspace_connectors" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "webhookUrl" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT 'Team Webhook',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_connectors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workspace_connectors_companyId_key" ON "workspace_connectors"("companyId");

-- AddForeignKey
ALTER TABLE "workspace_connectors" ADD CONSTRAINT "workspace_connectors_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
