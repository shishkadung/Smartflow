// The server decides how much of a folder this account may read; anything but "full" has no details or history.
export function isRestrictedFolder(document) {
  return Boolean(document?.access_level) && document.access_level !== 'full'
}

export function restrictedFolderNote(document) {
  const lead = document?.access_level === 'related' ? 'This folder is linked to a request you can see.' : 'This folder belongs to another office.'
  return `${lead} You can see its title and where it is. Its details and history are not shown.`
}
