import Foundation
enum Site: Hashable { case sakai, mail }
let site=Site.sakai
func visible(sakaiEnabled:Bool,sakaiLocal:Bool,mailEnabled:Bool,mailLocal:Bool)->Bool {
    var statuses=Set<Site>(), savedAutofill=Set<Site>()
    if sakaiEnabled { statuses.insert(.sakai) }
    if sakaiLocal { savedAutofill.insert(.sakai) }
    if mailEnabled { statuses.insert(.mail) }
    if mailLocal { savedAutofill.insert(.mail) }
    return statuses.contains(site) || savedAutofill.contains(site)
}
var cases=0
for enabled in [false,true] {
    for saved in [false,true] {
        for otherEnabled in [false,true] {
            for otherSaved in [false,true] {
                precondition(visible(sakaiEnabled:enabled,sakaiLocal:saved,mailEnabled:otherEnabled,mailLocal:otherSaved)==(enabled||saved))
                cases+=1
            }
        }
    }
}
print("Deletion visibility:",cases,"per-site combinations passed")
