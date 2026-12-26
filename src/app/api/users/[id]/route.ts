import { NextResponse } from 'next/server';
import prisma from '../../../../lib/prisma';
import { getServerSession } from "next-auth";
import { authOptions } from "../../../../lib/auth";
import bcrypt from 'bcrypt';
import { isHiddenSuperAdmin, getHiddenSuperAdminUsernames } from '../../../../lib/superadmin';

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const { id } = await params;
    const userId = Number(id);
    if (isNaN(userId)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

    const currentAdminId = Number(session.user.id);
    if (userId === currentAdminId) {
      return NextResponse.json({ error: "No puedes eliminar tu propio usuario administrador" }, { status: 400 });
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, userName: true }
    });
    if (!targetUser) {
      return NextResponse.json({ error: "Usuario no encontrado" }, { status: 404 });
    }
    if (isHiddenSuperAdmin(targetUser.userName)) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 });
    }

    const hiddenUsernames = getHiddenSuperAdminUsernames();

    await prisma.$transaction(async (tx) => {
      // 1. Clear activeWaiterId if this user is currently set as the active waiter
      await tx.globalSettings.updateMany({
        where: { activeWaiterId: userId },
        data: { activeWaiterId: null }
      });

      // 2. Reassign historical orders to a visible admin user so sales history is preserved
      const targetAdmin = !isNaN(currentAdminId)
        ? await tx.user.findUnique({ where: { id: currentAdminId } })
        : null;
      const visibleTargetAdmin =
        targetAdmin && !isHiddenSuperAdmin(targetAdmin.userName) ? targetAdmin : null;

      const fallbackUser = visibleTargetAdmin || await tx.user.findFirst({
        where: { id: { not: userId }, role: 'ADMIN', userName: { notIn: hiddenUsernames } },
        orderBy: { id: 'asc' }
      }) || await tx.user.findFirst({
        where: { id: { not: userId }, userName: { notIn: hiddenUsernames } },
        orderBy: { id: 'asc' }
      });

      if (fallbackUser) {
        await tx.order.updateMany({
          where: { userId },
          data: { userId: fallbackUser.id }
        });
      }

      // 3. Delete the user
      await tx.user.delete({ where: { id: userId } });
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE User Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const { id } = await params;
    const userId = Number(id);
    if (isNaN(userId)) return NextResponse.json({ error: "Invalid ID" }, { status: 400 });

    const { password } = await req.json();
    if (!password) return NextResponse.json({ error: "Password required" }, { status: 400 });

    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, userName: true }
    });
    if (!targetUser) {
      return NextResponse.json({ error: "Usuario no encontrado" }, { status: 404 });
    }
    if (isHiddenSuperAdmin(targetUser.userName) && !isHiddenSuperAdmin(session.user.email)) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.user.update({
      where: { id: userId },
      data: { hashedPassword }
    });

    return NextResponse.json({ success: true, user: { id: user.id } });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
