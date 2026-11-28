-- AlterTable
ALTER TABLE `demosession` ADD COLUMN `assignedStaffUserId` INTEGER NULL;

-- CreateIndex
CREATE INDEX `DemoSession_assignedStaffUserId_idx` ON `DemoSession`(`assignedStaffUserId`);

-- AddForeignKey
ALTER TABLE `DemoSession` ADD CONSTRAINT `DemoSession_assignedStaffUserId_fkey` FOREIGN KEY (`assignedStaffUserId`) REFERENCES `StaffUser`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
