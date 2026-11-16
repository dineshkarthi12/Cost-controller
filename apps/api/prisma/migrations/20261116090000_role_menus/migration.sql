-- Sidebar menu per role (administrators can change a role's menu).

-- AlterTable
ALTER TABLE "Role" ADD COLUMN     "menuCustomised" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "menuModules" TEXT[] DEFAULT ARRAY[]::TEXT[];

