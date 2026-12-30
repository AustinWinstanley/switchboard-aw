-- Bookings made through the public API before SW-104 were stored with their local
-- times read as UTC. This marks the ones stored correctly, so that correcting the
-- old rows can never touch a new one, whenever either change is deployed.
ALTER TABLE "bookings" ADD COLUMN "api_times_utc" BOOLEAN NOT NULL DEFAULT false;
