#!/usr/bin/env python3
"""Exercise the 180 settings entry point and real link inventory. No network or logins."""
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

if not __debug__:
    raise SystemExit("Run without Python optimization so that assertions execute")

app = Path(sys.argv[1])
sources = app / "Sources"
profile = (sources / "ProfileView.swift").read_text()
settings = (sources / "UniversityWebAutofillSettings.swift").read_text()
catalog = (sources / "PasswordSiteCatalog.swift").read_text()
views = (sources / "SystemPasswordSiteSections.swift").read_text()
policy = (sources / "UniversityWebAutofill.swift").read_text()

assert 'Text("Пароли и вход")' in profile and 'Label("Автозаполнение сайтов"' in profile
assert 'requirePasscode: true)' in profile and 'UniversityWebAutofillSettings()' in profile
assert 'ForEach(UniversityWebSite.allCases)' in settings
assert 'PasswordSiteCatalog.resourceForManagedSite(site.origin)' in settings
assert 'SystemPasswordSiteSections()' in settings
assert settings.index('ForEach(UniversityWebSite.allCases)') < settings.index('SystemPasswordSiteSections()')
footer_expression = re.search(r"let managedSites = (.*?)\n\s*Text\(", profile, re.S).group(1).strip()
assert "UniversityWebSite.allCases" in footer_expression and ".cabinet" in footer_expression
assert "Подстановка Арктики настраивается отдельно: \\(managedSites)." in profile
site_registry = "enum UniversityWebSite:" + policy.split("enum UniversityWebSite:", 1)[1].split("    static func forPage(", 1)[0] + "}\n"
assert 'UniversityWebSite.allCases.map(\\.origin)' in views
assert 'store.items + home + subjects' in views
assert 'tile.kind == .link' in views and 'filter { !$0.isFile }' in views
assert 'NavigationLink {' in views and 'PasswordSiteLinkView(entry: entry)' in views
assert 'Section("Системные «Пароли» iPhone")' in views
assert 'if entry.origin.scheme == "https"' in views
assert 'SiteTabs.shared.open(entry.resource)' in views
assert 'openURL(entry.url)' in views
assert "Text(entry.origin.authority" in views and 'Section(entry.origin.id)' in views
for forbidden in ['URLSession', 'Keychain', 'CredentialStore', 'WebView', 'callAsyncJavaScript',
                  'evaluateJavaScript', 'contentsOf:', 'UIPasteboard']:
    assert forbidden not in catalog + views, forbidden
print("PASS: actual Profile → Passwords → websites → entry → existing in-app/external open; no credential API", flush=True)

resource = (sources / "Models.swift").read_text().split("final class ResourceStore", 1)[0]
libraries = (sources / "Libraries.swift").read_text().split("struct LibraryLink: Identifiable",1)[1]
libraries = "struct LibraryLink: Identifiable" + libraries.split("/// Плитка «Библиотеки»",1)[0]
harness = r'''
import Foundation
typealias Catalog = PasswordSiteCatalog
func link(_ title: String, _ url: String) -> Resource {
    Resource(title: title, subtitle: "", url: url, icon: "link", category: "Fixture")
}
let managed = UniversityWebSite.allCases.map(\.origin)
precondition(Set(managed) == ["https://sakai.narfu.ru", "https://edu.narfu.ru", "https://lk.narfu.ru"])
precondition(UniversityWebSite.allCases.count == 3)
// Real SwiftUI footer expression is inserted below.
__ACTUAL_FOOTER__
precondition(Set(footer.components(separatedBy: ", ")) == ["Sakai", "Почта САФУ", "Личный кабинет САФУ"])
let base = Catalog.entries(managedOrigins: managed, saved: Resource.defaults + Resource.teacherDefaults)
let university = base.filter { $0.group == .university }
let libraries = base.filter { $0.group == .libraries }
precondition(university.map(\.id) == [
    "https://office.edu.narfu.ru",
    "https://narfu.antiplagiat.ru", "https://edx2.narfu.ru", "https://narfu.ru"
])
precondition(university.first { $0.id == "https://narfu.ru" }?.url.absoluteString == "https://narfu.ru")
precondition(university.first { $0.id == "https://narfu.ru" }?.access == .oldEntry)
for origin in managed {
    precondition(Catalog.resourceForManagedSite(origin)?.url == origin && !base.contains { $0.id == origin })
}
precondition(Catalog.resourceForManagedSite("https://sakai.narfu.ru.example.invalid") == nil)
precondition(base.allSatisfy { $0.origin.host != "ruz.narfu.ru" })
precondition(libraries.count == 10 && libraries.map(\.url.absoluteString) == Libraries.all.map(\.resource.url))
precondition(libraries.filter { $0.access == .publicResource }.map(\.origin.host) == ["cyberleninka.ru", "library.narfu.ru"])
precondition(base.filter { $0.group == .saved }.isEmpty)
precondition(Set(base.map(\.id)).count == base.count)

// Custom casing, default port aliases and different paths use one entry.
// Subdomains, non-default ports, HTTP and trailing-dot names stay separate.
var count = 0
for number in 0..<96 {
    for rotation in 0..<3 {
        let domain = "example\(number).invalid"
        let first = link("Первый", "https://\(domain)/first?from=list")
        let same = link("Та же область", "HTTPS://\(domain.uppercased()):443/second#form")
        let third = link("Та же область", "https://\(domain)/third")
        let duplicates = [first, same, third]
        let ordered = Array(duplicates[rotation...] + duplicates[..<rotation])
        let edges = ordered + [
            link("Дочерний домен", "https://login.\(domain)/entry"),
            link("Другой порт", "https://\(domain):8443/auth"),
            link("HTTP", "http://\(domain):80/account"),
            link("Точка в конце", "https://\(domain)./signin"),
            link("Похожее название", "https://sakai.narfu.ru.\(domain)/portal/"),
            link("Подмена встроенного", "https://office.edu.narfu.ru/other"),
            link("Учебник", "https://sakai.narfu.ru/portal/site/course"),
            link("Почта", "https://edu.narfu.ru/?Skin=hPronto-"),
            link("Личный кабинет", "https://lk.narfu.ru:443/login"),
            link("Локальная схема", "file:///test"),
            link("App link", "safu://site"),
            link("Строка не URL", "garbage"),
            link("Userinfo", "https://fixture:x@\(domain)/a"),
            link("Недопустимый порт", "https://\(domain):99999/a")
        ]
        let all = Catalog.entries(managedOrigins: managed, saved: edges + Resource.defaults + Resource.teacherDefaults)
        let saved = all.filter { $0.group == .saved }
        precondition(saved.map(\.id) == [
            "https://\(domain)", "https://login.\(domain)", "https://\(domain):8443",
            "http://\(domain)", "https://\(domain).", "https://sakai.narfu.ru.\(domain)"
        ], "\(saved.map(\.id))")
        precondition(saved.first?.resource == ordered.first)
        precondition(saved.first?.url.absoluteString == URL(string: ordered[0].url)?.absoluteString)
        precondition(saved[3].access == .insecureLink && saved[3].origin.authority == domain)
        precondition(saved[2].origin.authority == "\(domain):8443")
        precondition(saved[5].access == .systemPasswords)
        precondition(all.first { $0.id == "https://office.edu.narfu.ru" }?.url.absoluteString == "https://office.edu.narfu.ru")
        precondition(Set(all.map(\.id)).count == all.count)
        count += 1
    }
}
precondition(PasswordSiteOrigin("https://[::1]:8443/page")?.id == "https://[::1]:8443")
precondition(PasswordSiteOrigin("https://[::1]/") != PasswordSiteOrigin("http://[::1]/"))
print("PASS: real three-site registry, no duplicate personal cabinet, built-in routes and \(count) origin/order combinations, opening URL preserved and no duplicate origins")
'''

swiftc = shutil.which("swiftc")
assert swiftc, "Swift compiler required"
subprocess.run([swiftc, "-frontend", "-parse",
                *(str(sources / name) for name in [
                    "ProfileView.swift", "UniversityWebAutofillSettings.swift",
                    "PasswordSiteCatalog.swift", "SystemPasswordSiteSections.swift"
                ])], check=True)

with tempfile.TemporaryDirectory() as d:
    d = Path(d)
    (d / "Fixtures.swift").write_text(resource + "\n" + libraries + "\n" + site_registry)
    (d / "main.swift").write_text(harness.replace("__ACTUAL_FOOTER__", "let footer = " + footer_expression))
    linker = ["-use-ld=lld"] if sys.platform == "linux" and shutil.which("ld.gold") is None else []
    subprocess.run([swiftc, *linker, str(sources / "PasswordSiteCatalog.swift"), str(d / "Fixtures.swift"),
                    str(d / "main.swift"), "-o", str(d / "catalog-test")], check=True)
    subprocess.run([str(d / "catalog-test")], check=True)
