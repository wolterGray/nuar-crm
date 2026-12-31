-- Add an independent payroll source for elapsed, financially unsettled appointments.
ALTER TABLE "EmployeeEarning" ADD COLUMN "calendarEntryId" INTEGER;
CREATE UNIQUE INDEX "EmployeeEarning_calendarEntryId_employeeId_key" ON "EmployeeEarning"("calendarEntryId", "employeeId");
ALTER TABLE "EmployeeEarning" ADD CONSTRAINT "EmployeeEarning_calendarEntryId_fkey" FOREIGN KEY ("calendarEntryId") REFERENCES "CalendarEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
