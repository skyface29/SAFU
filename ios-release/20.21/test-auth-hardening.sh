#!/usr/bin/env bash
set -euo pipefail
root="${1:?pass reconstructed SAFU source directory}"
cd "$root"
if grep -Eq 'safuLogin|LoginScript|SessionKeeper|fillPasswordNow|model\.loginUser|web\.autoLogin|web\.savePasswords' Sources/{WebScreen,Passwords,ProfileView,GradeSync,Sakai,MailWatch}.swift; then
  echo 'A legacy browser password or cookie bridge is still referenced' >&2
  exit 1
fi
grep -Fq 'config.websiteDataStore = .default()' Sources/WebScreen.swift
grep -Fq 'status = SecItemUpdate' Sources/Passwords.swift
grep -Fq 'guard status == errSecSuccess else { return false }' Sources/Passwords.swift
grep -Fq 'Keychain.delete("cookies")' Sources/Passwords.swift
grep -Fq 'guard let c = credential else { return nil }' Sources/MailWatch.swift
if grep -Eq 'CredentialStore\.all\(' Sources/MailWatch.swift; then
  echo 'Mail must not reuse unrelated website credentials' >&2
  exit 1
fi
if [[ "${2-}" == transport ]]; then
  grep -Fq 'completionHandler(nil)' Sources/Passwords.swift
  for component in Sakai GradeSync MailWatch; do
    grep -Fq 'delegate: NoCredentialRedirects.shared' "Sources/$component.swift"
  done
fi
echo 'Credential configuration and legacy bridge source guards passed'
