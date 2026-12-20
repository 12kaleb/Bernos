import { getServerEnv } from '../config/env.ts';
import type { ReturnRequestRecord } from '../../shared/types.ts';
import type { ServerOrderRecord } from '../store.ts';

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendTeamInviteEmail(params: {
  toEmail: string;
  toName: string;
  role: 'ADMIN' | 'TEAM';
  branchName?: string;
  inviteUrl: string;
  invitedByEmail: string;
  disableEmailSend?: boolean;
}): Promise<{ sent: boolean; note: string }> {
  if (params.disableEmailSend) {
    return {
      sent: false,
      note: 'Single-use invitation link generated. Share it directly with your teammate.',
    };
  }
  const env = getServerEnv();
  const resendApiKey = env.RESEND_API_KEY ?? '';
  if (!resendApiKey) {
    return {
      sent: false,
      note: 'Single-use setup link generated. Copy and send it to your colleague (add RESEND_API_KEY in Secrets to send emails automatically).',
    };
  }
  const fromAddress = env.EMAIL_FROM || 'Bernos Studio <onboarding@resend.dev>';
  const branchLabel = params.branchName || 'Assigned Studio Branch';
  const roleSummary =
    params.role === 'ADMIN'
      ? `BRANCH ADMIN (${branchLabel} — Branch catalog, orders, dispatch & staff)`
      : `TEAM (${branchLabel} — Customer orders, QR pickup verification, dispatch & SKU stock)`;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [params.toEmail],
        subject: `You're invited to BERNOS Studio · ${branchLabel} (${params.role})`,
        text: [
          `Hi ${params.toName},`,
          '',
          `${params.invitedByEmail} invited you to join the BERNOS Studio Workspace as ${roleSummary}.`,
          `Branch Scope: ${branchLabel}`,
          '',
          `Set your password using this single-use link (expires in 72 hours):`,
          params.inviteUrl,
          '',
          'Password rules: min 10 characters, uppercase, lowercase, number, special character, no spaces.',
        ].join('\n'),
        html: `
          <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#F1F0EA;color:#101010;border:2px solid #101010;">
            <p style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 8px;">BERNOS STUDIO INVITATION · ${escapeHtmlText(branchLabel)}</p>
            <h1 style="font-size:24px;margin:0 0 16px;">SET YOUR TEAM PASSWORD</h1>
            <p style="font-size:14px;line-height:1.5;">Hi <strong>${escapeHtmlText(params.toName)}</strong>,</p>
            <p style="font-size:14px;line-height:1.5;"><strong>${escapeHtmlText(params.invitedByEmail)}</strong> added your account (<strong>${escapeHtmlText(params.toEmail)}</strong>) with <strong>${escapeHtmlText(roleSummary)}</strong> access.</p>
            <p style="margin:24px 0;"><a href="${escapeHtmlText(params.inviteUrl)}" style="display:inline-block;background:#101010;color:#C1FF00;padding:12px 22px;text-decoration:none;font-weight:700;font-size:12px;letter-spacing:0.06em;">SET PASSWORD &amp; ACTIVATE</a></p>
            <p style="font-size:12px;line-height:1.5;color:#444;">Password requirements: at least 10 characters, 1 uppercase, 1 lowercase, 1 number, 1 special symbol, no spaces.</p>
          </div>
        `,
      }),
    });
    if (!resp.ok) {
      return {
        sent: false,
        note: `Email dispatch returned ${resp.status}. Share the single-use setup link directly below.`,
      };
    }
    return {
      sent: true,
      note: `Invitation email sent to ${params.toEmail}. You can also copy the link below.`,
    };
  } catch {
    return {
      sent: false,
      note: 'Could not reach email service. Share the single-use setup link directly below.',
    };
  }
}

export async function sendOrderConfirmationEmail(params: {
  order: ServerOrderRecord;
  originUrl: string;
  disableEmailSend?: boolean;
}): Promise<{ sent: boolean }> {
  if (params.disableEmailSend) {
    return { sent: false };
  }
  const env = getServerEnv();
  const resendApiKey = env.RESEND_API_KEY ?? '';
  if (!resendApiKey || !params.order.email) {
    return { sent: false };
  }
  const fromAddress = env.EMAIL_FROM || 'Bernos Studio <onboarding@resend.dev>';
  const trackUrl = `${params.originUrl.replace(/\/+$/, '')}/?track=${encodeURIComponent(params.order.orderNumber)}`;
  const itemsLines = params.order.items
    .map(
      (item) =>
        `• ${item.name} (${item.size}${item.colorName ? `, ${item.colorName}` : ''}) × ${item.quantity} — $${(item.lineTotalCents / 100).toFixed(2)}`
    )
    .join('\n');

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [params.order.email],
        subject: `BERNOS Order Confirmation · ${params.order.orderNumber}`,
        text: [
          `Thank you for your BERNOS order, ${params.order.customerName}.`,
          '',
          `Order Number: ${params.order.orderNumber}`,
          `Verification Code (keep private for pickup/handoff): ${params.order.verificationCode}`,
          `Status: ${params.order.status}`,
          `Payment: ${params.order.paymentStatus} (${params.order.paymentMethod})`,
          '',
          itemsLines,
          '',
          `Goods Total: $${(params.order.totalCents / 100).toFixed(2)}`,
          params.order.driverDeliveryFeeCents > 0
            ? `Driver Fee (paid to courier at arrival): $${(params.order.driverDeliveryFeeCents / 100).toFixed(2)}`
            : '',
          '',
          `Track your order anytime: ${trackUrl}`,
        ]
          .filter(Boolean)
          .join('\n'),
        html: `
          <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#F1F0EA;color:#101010;border:2px solid #101010;">
            <p style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 8px;">BERNOS STUDIO · ORDER CONFIRMATION</p>
            <h1 style="font-size:22px;margin:0 0 12px;">ORDER ${escapeHtmlText(params.order.orderNumber)}</h1>
            <p style="font-size:13px;line-height:1.5;margin:0 0 12px;">Hi <strong>${escapeHtmlText(params.order.customerName)}</strong>, your order is recorded at <strong>${escapeHtmlText(params.order.branchName || params.order.branchId)}</strong>.</p>
            <p style="font-size:12px;background:#101010;color:#C1FF00;padding:10px 12px;margin:12px 0;">Pickup / Delivery Verification Code: <strong>${escapeHtmlText(params.order.verificationCode)}</strong></p>
            <p style="font-size:13px;margin:12px 0;">Goods Total: <strong>$${(params.order.totalCents / 100).toFixed(2)}</strong></p>
            <p style="margin:20px 0;"><a href="${escapeHtmlText(trackUrl)}" style="display:inline-block;background:#101010;color:#F1F0EA;padding:10px 18px;text-decoration:none;font-weight:700;font-size:12px;">TRACK YOUR ORDER</a></p>
          </div>
        `,
      }),
    });
    return { sent: resp.ok };
  } catch {
    return { sent: false };
  }
}

export async function sendRestockAlertEmail(params: {
  toEmail: string;
  productId: string;
  productName: string;
  size: string;
  availableStock: number;
  originUrl?: string;
  disableEmailSend?: boolean;
}): Promise<{ sent: boolean }> {
  if (params.disableEmailSend || !params.toEmail) {
    return { sent: false };
  }
  const env = getServerEnv();
  const resendApiKey = env.RESEND_API_KEY ?? '';
  if (!resendApiKey) {
    return { sent: false };
  }
  const fromAddress = env.EMAIL_FROM || 'Bernos Studio <onboarding@resend.dev>';
  const baseUrl = (params.originUrl || env.APP_URL || 'https://bernos.studio').replace(/\/+$/, '');
  const shopUrl = `${baseUrl}/?product=${encodeURIComponent(params.productId)}`;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [params.toEmail],
        subject: `Back in stock: ${params.productName} (Size ${params.size}) · BERNOS`,
        text: [
          `Good news — ${params.productName} in size ${params.size} is back in stock (${params.availableStock} available).`,
          '',
          `Shop now before it sells out again: ${shopUrl}`,
        ].join('\n'),
        html: `
          <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#F1F0EA;color:#101010;border:2px solid #101010;">
            <p style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 8px;">BERNOS STUDIO · RESTOCK ALERT</p>
            <h1 style="font-size:22px;margin:0 0 12px;">${escapeHtmlText(params.productName)}</h1>
            <p style="font-size:14px;line-height:1.5;margin:0 0 16px;">Size <strong>${escapeHtmlText(params.size)}</strong> is back in stock with <strong>${Math.max(1, Math.round(params.availableStock))}</strong> piece(s) available.</p>
            <p style="margin:20px 0;"><a href="${escapeHtmlText(shopUrl)}" style="display:inline-block;background:#101010;color:#C1FF00;padding:12px 22px;text-decoration:none;font-weight:700;font-size:12px;letter-spacing:0.06em;">SHOP NOW</a></p>
          </div>
        `,
      }),
    });
    return { sent: resp.ok };
  } catch {
    return { sent: false };
  }
}

export async function sendOrderStatusUpdateEmail(params: {
  order: ServerOrderRecord;
  originUrl?: string;
  disableEmailSend?: boolean;
}): Promise<{ sent: boolean }> {
  const { order } = params;
  if (params.disableEmailSend || !order.email) {
    return { sent: false };
  }
  const statusCopyMap: Partial<Record<ServerOrderRecord['status'], { heading: string; body: string }>> = {
    READY_FOR_PICKUP: {
      heading: 'READY FOR STUDIO PICKUP',
      body: `Your order ${order.orderNumber} is packed and waiting at ${order.branchName || order.branchId}. Bring your verification code ${order.verificationCode} when picking up.`,
    },
    OUT_FOR_DELIVERY: {
      heading: 'OUT FOR DELIVERY',
      body: `Your order ${order.orderNumber} has left ${order.branchName || order.branchId} with our courier. Keep verification code ${order.verificationCode} ready for handoff.`,
    },
    SHIPPED: {
      heading: 'ORDER SHIPPED',
      body: `Your order ${order.orderNumber} is on the way from ${order.branchName || order.branchId}.`,
    },
    COMPLETED: {
      heading: 'ORDER DELIVERED & COMPLETED',
      body: `Your order ${order.orderNumber} is complete. Need a different fit? You can request a return or size exchange directly from Track Order.`,
    },
    CANCELLED: {
      heading: 'ORDER CANCELLED',
      body: `Your order ${order.orderNumber} has been cancelled${order.cancelReason ? ` (${order.cancelReason})` : ''}.`,
    },
  };
  const copy = statusCopyMap[order.status];
  if (!copy) {
    return { sent: false };
  }

  const env = getServerEnv();
  const resendApiKey = env.RESEND_API_KEY ?? '';
  if (!resendApiKey) {
    return { sent: false };
  }
  const fromAddress = env.EMAIL_FROM || 'Bernos Studio <onboarding@resend.dev>';
  const baseUrl = (params.originUrl || env.APP_URL || 'https://bernos.studio').replace(/\/+$/, '');
  const trackUrl = `${baseUrl}/?track=${encodeURIComponent(order.orderNumber)}`;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [order.email],
        subject: `${copy.heading} · ${order.orderNumber} · BERNOS`,
        text: [
          `Hi ${order.customerName},`,
          '',
          copy.body,
          '',
          `Track order & request return/exchange: ${trackUrl}`,
        ].join('\n'),
        html: `
          <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#F1F0EA;color:#101010;border:2px solid #101010;">
            <p style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 8px;">BERNOS STUDIO · ORDER UPDATE</p>
            <h1 style="font-size:22px;margin:0 0 12px;">${escapeHtmlText(copy.heading)}</h1>
            <p style="font-size:14px;line-height:1.5;margin:0 0 16px;">${escapeHtmlText(copy.body)}</p>
            <p style="margin:20px 0;"><a href="${escapeHtmlText(trackUrl)}" style="display:inline-block;background:#101010;color:#C1FF00;padding:12px 22px;text-decoration:none;font-weight:700;font-size:12px;letter-spacing:0.06em;">VIEW ORDER STATUS</a></p>
          </div>
        `,
      }),
    });
    return { sent: resp.ok };
  } catch {
    return { sent: false };
  }
}
export async function sendReturnStatusUpdateEmail(params: {
  request: ReturnRequestRecord;
  originUrl?: string;
  disableEmailSend?: boolean;
}): Promise<{ sent: boolean }> {
  const { request } = params;
  if (params.disableEmailSend || !request.customerEmail) {
    return { sent: false };
  }
  const kindLabel = request.kind === 'EXCHANGE' ? 'size exchange' : 'return';
  const itemSummary = `${request.productName} (${request.size}${request.colorName ? `, ${request.colorName}` : ''})`;
  const swapSuffix =
    request.kind === 'EXCHANGE' && request.requestedSize
      ? ` into size ${request.requestedSize}`
      : '';
  const noteSuffix = request.staffNote ? ` Studio note: ${request.staffNote}` : '';

  const statusCopyMap: Partial<Record<ReturnRequestRecord['status'], { heading: string; body: string }>> = {
    APPROVED: {
      heading: request.kind === 'EXCHANGE' ? 'EXCHANGE APPROVED' : 'RETURN APPROVED',
      body: `Your ${kindLabel} request for ${itemSummary}${swapSuffix} on order ${request.orderNumber} has been approved. Please bring or send the garment back to your branch studio.${noteSuffix}`,
    },
    DECLINED: {
      heading: request.kind === 'EXCHANGE' ? 'EXCHANGE DECLINED' : 'RETURN DECLINED',
      body: `We could not approve your ${kindLabel} request for ${itemSummary}${swapSuffix} on order ${request.orderNumber}.${noteSuffix}`,
    },
    COMPLETED: {
      heading: request.kind === 'EXCHANGE' ? 'EXCHANGE COMPLETED' : 'RETURN COMPLETED',
      body: `Your ${kindLabel} request for ${itemSummary}${swapSuffix} on order ${request.orderNumber} is now complete and inventory has been updated.${noteSuffix}`,
    },
  };
  const copy = statusCopyMap[request.status];
  if (!copy) {
    return { sent: false };
  }

  const env = getServerEnv();
  const resendApiKey = env.RESEND_API_KEY ?? '';
  if (!resendApiKey) {
    return { sent: false };
  }
  const fromAddress = env.EMAIL_FROM || 'Bernos Studio <onboarding@resend.dev>';
  const baseUrl = (params.originUrl || env.APP_URL || 'https://bernos.studio').replace(/\/+$/, '');
  const trackUrl = `${baseUrl}/?track=${encodeURIComponent(request.orderNumber)}`;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [request.customerEmail],
        subject: `${copy.heading} · ${request.orderNumber} · BERNOS`,
        text: [
          `Hi ${request.customerName},`,
          '',
          copy.body,
          '',
          `View order details: ${trackUrl}`,
        ].join('\n'),
        html: `
          <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#F1F0EA;color:#101010;border:2px solid #101010;">
            <p style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 8px;">BERNOS STUDIO · RETURN &amp; EXCHANGE UPDATE</p>
            <h1 style="font-size:22px;margin:0 0 12px;">${escapeHtmlText(copy.heading)}</h1>
            <p style="font-size:14px;line-height:1.5;margin:0 0 16px;">${escapeHtmlText(copy.body)}</p>
            <p style="margin:20px 0;"><a href="${escapeHtmlText(trackUrl)}" style="display:inline-block;background:#101010;color:#C1FF00;padding:12px 22px;text-decoration:none;font-weight:700;font-size:12px;letter-spacing:0.06em;">VIEW ORDER STATUS</a></p>
          </div>
        `,
      }),
    });
    return { sent: resp.ok };
  } catch {
    return { sent: false };
  }
}
