import * as segment from './segment'
import * as pole from './pole'
import * as ot from './ot'
import * as splice from './splice'
import * as route from './route'
import * as fault from './fault'
import * as recover from './recover'
import * as margin from './margin'
import * as device from './device'
import * as photo from './photo'
import * as colony from './colony'
import * as posted from './posted'
import * as contract from './contract'
import * as plan from './plan'
import * as report from './report'
import * as archive from './archive'
import * as stats from './stats'
import * as handover from './handover'
import * as affiliation from './affiliation'
import * as review from './review'

const DOMAINS = {
  segment,
  pole,
  ot,
  splice,
  route,
  fault,
  recover,
  margin,
  device,
  photo,
  colony,
  posted,
  contract,
  plan,
  report,
  archive,
  stats,
  handover,
  affiliation,
  review,
}

export function domainFor(key: string) {
  const domain = DOMAINS[key as keyof typeof DOMAINS]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
