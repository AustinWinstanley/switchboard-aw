-- CreateTable
CREATE TABLE "api_key_rate_limits" (
    "api_key_id" TEXT NOT NULL,
    "admitted_at" TIMESTAMPTZ(6)[],

    CONSTRAINT "api_key_rate_limits_pkey" PRIMARY KEY ("api_key_id")
);

-- AddForeignKey
ALTER TABLE "api_key_rate_limits" ADD CONSTRAINT "api_key_rate_limits_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

