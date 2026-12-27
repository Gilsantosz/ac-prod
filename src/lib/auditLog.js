/**
 * Leo Flow — Audit Log Helper
 *
 * Helper para registrar ações do usuário em system_audit_logs.
 * Chamado no frontend para eventos que NÃO são cobertos pelos triggers do banco.
 *
 * SEGURANÇA: A RPC confirma a gravação e resolve a identidade autenticada no servidor.
 * Nunca inclui senhas ou dados sensíveis no metadata.
 */

import { recordAuditEvent } from './auditDelivery';

export function auditLog(action, entity = null, entityId = null, metadata = {}, options = {}) {
  // Older callers submit a single event object (for example label printing).
  if (action && typeof action === 'object') {
    const event = action;
    return auditLog(event.action, event.entity, event.entityId ?? event.entity_id,
      event.details ?? event.metadata ?? {}, event.options ?? event);
  }
  return recordAuditEvent(action, {
    entity, entity_id: entityId == null ? null : String(entityId), metadata,
    entity_label: options.entityLabel || null, page: options.page, route: options.route,
    old_value: options.oldValue || null, new_value: options.newValue || null,
    success: options.success !== false, error_message: options.errorMessage || null,
  });
}

// ─── Ações pré-definidas para consistência ──────────────────
export const AUDIT_ACTIONS = {
  // Auth
  LOGIN:                    'login',
  LOGOUT:                   'logout',
  LOGIN_FAILED:             'login_failed',
  PAGE_ACCESS:              'page_access',

  // Produção
  PRODUCTION_CREATE:        'production_create',
  PRODUCTION_UPDATE:        'production_update',
  PRODUCTION_DELETE:        'production_delete',

  // Ocorrências
  OCCURRENCE_CREATE:        'occurrence_create',
  ALERT_RESOLVE:            'alert_resolve',

  // Promob
  PROMOB_XML_IMPORT:        'promob_xml_import',
  PROMOB_API_SYNC:          'promob_api_sync',

  // Rastreabilidade
  ORDER_CREATE:             'order_create',
  LOT_UPDATE:               'lot_update',
  PIECE_MOVE:               'piece_move',
  STEP_START:               'step_start',
  STEP_FINISH:              'step_finish',
  STEP_SCRAP:               'step_scrap',
  STEP_REWORK:              'step_rework',
  LOT_BLOCK:                'lot_block',
  LOT_UNBLOCK:              'lot_unblock',

  // Embalagem e expedição
  PACKAGE_CREATE:           'package_create',
  PACKAGE_CLOSE:            'package_close',
  SHIPMENT_DISPATCH:        'shipment_dispatch',

  // Relatórios
  REPORT_EXPORT:            'report_export',
  BACKUP_DOWNLOAD:          'backup_download',
  GOOGLE_DRIVE_ARCHIVE_SYNC: 'google_drive_archive_sync',

  // Admin
  USER_UPDATE:              'user_update',
  PERMISSION_CHANGE:        'permission_change',
  API_CONFIG_CHANGE:        'api_config_change',
  BACKUP_CONFIG_CHANGE:     'backup_config_change',
};
