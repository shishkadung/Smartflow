import { OTHER_DOCUMENT_TYPE } from './tracking.js'

/** Folder type a handler registers for an accepted request (matches the linked-request Register flow). */
export function folderTypeForRequest(request) {
  if (request?.document_category === 'budget') return 'Approved Budget'
  if (request?.document_category === 'disbursement') return 'Disbursement Voucher'
  return OTHER_DOCUMENT_TYPE
}

/**
 * Accepted requests this office can answer by registering the folder it already holds.
 * Presentation only: the same conditions the linked Register flow enforces (accepted, handled by the
 * user's office, no folder linked yet, and a folder type the office can register). Sorted by due date.
 */
export function requestsWaitingForFolder(requests, officeId, officeTypes) {
  const due = (request) => (request.required_by ? String(request.required_by).slice(0, 10) : '9999-12-31')
  return (Array.isArray(requests) ? requests : [])
    .filter((request) => request?.status === 'approved'
      && !request.related_document_id
      && Number(request.handler_office?.office_id) === Number(officeId)
      && officeTypes.includes(folderTypeForRequest(request)))
    .sort((a, b) => due(a).localeCompare(due(b)) || Number(a.id) - Number(b.id))
}

/**
 * Whether to offer "Register folder" right after a request is accepted: only staff of the handling
 * office, only while no folder is linked, and only for a folder type that office can register.
 * Presentation only: Register enforces the same conditions again.
 */
export function offerRegisterAfterAccept(request, user, officeTypes) {
  return Boolean(request)
    && user?.role === 'staff'
    && Number(request.handler_office?.office_id) === Number(user.office_id)
    && !request.related_document_id
    && officeTypes.includes(folderTypeForRequest(request))
}
