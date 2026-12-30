-- For the calendar and availability, which look up one resource's bookings by time. With
-- end_time included, bookings that ended before the day are skipped without reading their rows.
CREATE INDEX "bookings_resource_id_start_time_end_time_idx" ON "bookings"("resource_id", "start_time", "end_time");
