/**
 * Candidate company boards on public ATS job-board APIs. One line per board:
 *   token  domain  industry  [Display name]
 * Workday tokens are "tenant|wdN|site". Lines are verified with scripts/jobs-verify-seeds.ts, which writes the
 * boards that answered into data/seed-sources.json (the list the ingester actually seeds).
 */
export const CANDIDATES: Record<string, string> = {
  greenhouse: `
airbnb airbnb.com travel Airbnb
stripe stripe.com fintech Stripe
dropbox dropbox.com software Dropbox
figma figma.com software Figma
discord discord.com social Discord
robinhood robinhood.com fintech Robinhood
coinbase coinbase.com crypto Coinbase
reddit reddit.com social Reddit
pinterest pinterest.com social Pinterest
lyft lyft.com mobility Lyft
instacart instacart.com ecommerce Instacart
gitlab gitlab.com devtools GitLab
cloudflare cloudflare.com cloud-infrastructure Cloudflare
datadog datadoghq.com devtools Datadog
mongodb mongodb.com data-analytics MongoDB
elastic elastic.co data-analytics Elastic
hashicorp hashicorp.com devtools HashiCorp
twilio twilio.com software Twilio
okta okta.com cybersecurity Okta
asana asana.com software Asana
airtable airtable.com software Airtable
brex brex.com fintech Brex
gusto gusto.com hr-tech Gusto
affirm affirm.com fintech Affirm
chime chime.com fintech Chime
nerdwallet nerdwallet.com fintech NerdWallet
squarespace squarespace.com software Squarespace
duolingo duolingo.com education Duolingo
peloton onepeloton.com fitness Peloton
etsy etsy.com ecommerce Etsy
wayfair wayfair.com ecommerce Wayfair
hubspot hubspot.com marketing-tech HubSpot
toast toasttab.com software Toast
doordashusa doordash.com marketplace DoorDash
databricks databricks.com data-analytics Databricks
samsara samsara.com hardware Samsara
rubrik rubrik.com cybersecurity Rubrik
gongio gong.io software Gong
vercel vercel.com devtools Vercel
netlify netlify.com devtools Netlify
contentful contentful.com software Contentful
postman postman.com devtools Postman
grammarly grammarly.com ai Grammarly
carta carta.com fintech Carta
benchling benchling.com biotech Benchling
flexport flexport.com logistics Flexport
faire faire.com marketplace Faire
gopuff gopuff.com ecommerce Gopuff
thumbtack thumbtack.com marketplace Thumbtack
nextdoor nextdoor.com social Nextdoor
roblox roblox.com gaming Roblox
unity3d unity.com gaming Unity
epicgames epicgames.com gaming Epic Games
riotgames riotgames.com gaming Riot Games
twitch twitch.tv media Twitch
sofi sofi.com fintech SoFi
betterment betterment.com fintech Betterment
wealthfront wealthfront.com fintech Wealthfront
marqeta marqeta.com fintech Marqeta
checkr checkr.com hr-tech Checkr
lattice lattice.com hr-tech Lattice
anthropic anthropic.com ai Anthropic
scaleai scale.com ai Scale AI
getcruise getcruise.com automotive Cruise
waymo waymo.com automotive Waymo
nuro nuro.ai automotive Nuro
aurorainnovation aurora.tech automotive Aurora
zoox zoox.com automotive Zoox
applovin applovin.com adtech AppLovin
braze braze.com marketing-tech Braze
amplitude amplitude.com data-analytics Amplitude
mixpanel mixpanel.com data-analytics Mixpanel
fivetran fivetran.com data-analytics Fivetran
dbtlabsinc getdbt.com data-analytics dbt Labs
cockroachlabs cockroachlabs.com data-analytics Cockroach Labs
yugabyte yugabyte.com data-analytics Yugabyte
sentry sentry.io devtools Sentry
pagerduty pagerduty.com devtools PagerDuty
newrelic newrelic.com devtools New Relic
sumologic sumologic.com devtools Sumo Logic
sentinellabs sentinelone.com cybersecurity SentinelOne
wizinc wiz.io cybersecurity Wiz
snyk snyk.io cybersecurity Snyk
tailscale tailscale.com cybersecurity Tailscale
zscaler zscaler.com cybersecurity Zscaler
fastly fastly.com cloud-infrastructure Fastly
digitalocean digitalocean.com cloud-infrastructure DigitalOcean
cloudkitchens cloudkitchens.com food CloudKitchens
calendly calendly.com software Calendly
webflow webflow.com software Webflow
miro miro.com software Miro
intercom intercom.com software Intercom
mozilla mozilla.org software Mozilla
wikimedia wikimediafoundation.org nonprofit Wikimedia Foundation
khanacademy khanacademy.org education Khan Academy
coursera coursera.org education Coursera
udemy udemy.com education Udemy
chegg chegg.com education Chegg
quizlet quizlet.com education Quizlet
masterclass masterclass.com education MasterClass
outschool outschool.com education Outschool
twosigma twosigma.com fintech Two Sigma
janestreet janestreet.com fintech Jane Street
hudsonrivertrading hudsonrivertrading.com fintech Hudson River Trading
point72 point72.com fintech Point72
imc imc.com fintech IMC Trading
jumptrading jumptrading.com fintech Jump Trading
akunacapital akunacapital.com fintech Akuna Capital
oscar hioscar.com healthcare Oscar Health
headway headway.co healthcare Headway
lyrahealth lyrahealth.com healthcare Lyra Health
modernhealth modernhealth.com healthcare Modern Health
devotedhealth devoted.com healthcare Devoted Health
cityblockhealth cityblock.com healthcare Cityblock Health
flatironhealth flatiron.com healthcare Flatiron Health
tempus tempus.com healthcare Tempus
23andme 23andme.com biotech 23andMe
ginkgobioworks ginkgobioworks.com biotech Ginkgo Bioworks
recursionpharmaceuticals recursion.com biotech Recursion
insitro insitro.com biotech insitro
grail grail.com biotech GRAIL
twistbioscience twistbioscience.com biotech Twist Bioscience
10xgenomics 10xgenomics.com biotech 10x Genomics
color color.com healthcare Color Health
zocdoc zocdoc.com healthcare Zocdoc
includedhealth includedhealth.com healthcare Included Health
hingehealth hingehealth.com healthcare Hinge Health
omadahealth omadahealth.com healthcare Omada Health
noom noom.com healthcare Noom
calm calm.com healthcare Calm
goodrx goodrx.com healthcare GoodRx
verily verily.com healthcare Verily
gemini gemini.com crypto Gemini
chainalysis chainalysis.com crypto Chainalysis
consensys consensys.io crypto Consensys
circle circle.com crypto Circle
ripple ripple.com crypto Ripple
blockchain blockchain.com crypto Blockchain.com
alchemy alchemy.com crypto Alchemy
fireblocks fireblocks.com crypto Fireblocks
anchorage anchorage.com crypto Anchorage Digital
paxos paxos.com crypto Paxos
tripactions navan.com travel Navan
blend blend.com fintech Blend
upstart upstart.com fintech Upstart
lendingclub lendingclub.com fintech LendingClub
oportun oportun.com fintech Oportun
monzo monzo.com banking Monzo
wise wise.com fintech Wise
adyen adyen.com fintech Adyen
checkoutcom checkout.com fintech Checkout.com
gocardless gocardless.com fintech GoCardless
truelayer truelayer.com fintech TrueLayer
n26 n26.com banking N26
nubank nubank.com.br banking Nubank
acorns acorns.com fintech Acorns
public public.com fintech Public
addepar addepar.com fintech Addepar
smartsheet smartsheet.com software Smartsheet
boxinc box.com software Box
salesloft salesloft.com software Salesloft
highspot highspot.com software Highspot
clari clari.com software Clari
pendo pendo.io software Pendo
fullstory fullstory.com data-analytics FullStory
heap heap.io data-analytics Heap
optimizely optimizely.com marketing-tech Optimizely
launchdarkly launchdarkly.com devtools LaunchDarkly
circleci circleci.com devtools CircleCI
harnessinc harness.io devtools Harness
coda coda.io software Coda
confluent confluent.io data-analytics Confluent
starburst starburst.io data-analytics Starburst
dremio dremio.com data-analytics Dremio
clickhouse clickhouse.com data-analytics ClickHouse
timescale timescale.com data-analytics Timescale
neo4j neo4j.com data-analytics Neo4j
glossier glossier.com consumer Glossier
warbyparker warbyparker.com retail Warby Parker
allbirds allbirds.com retail Allbirds
renttherunway renttherunway.com retail Rent the Runway
stitchfix stitchfix.com retail Stitch Fix
thredup thredup.com retail thredUP
offerup offerup.com marketplace OfferUp
mercari mercari.com marketplace Mercari
seatgeek seatgeek.com entertainment SeatGeek
stubhub stubhub.com entertainment StubHub
eventbrite eventbrite.com entertainment Eventbrite
vimeo vimeo.com media Vimeo
medium medium.com media Medium
substack substack.com media Substack
patreon patreon.com media Patreon
kickstarter kickstarter.com marketplace Kickstarter
gofundme gofundme.com nonprofit GoFundMe
hopper hopper.com travel Hopper
getyourguide getyourguide.com travel GetYourGuide
buzzfeed buzzfeed.com media BuzzFeed
voxmedia voxmedia.com media Vox Media
axios axios.com media Axios
andurilindustries anduril.com aerospace Anduril
spacex spacex.com aerospace SpaceX
relativity relativityspace.com aerospace Relativity Space
rocketlab rocketlabusa.com aerospace Rocket Lab
planetlabs planet.com aerospace Planet
boomsupersonic boomsupersonic.com aerospace Boom Supersonic
jobyaviation jobyaviation.com aerospace Joby Aviation
skydio skydio.com hardware Skydio
flyzipline flyzipline.com logistics Zipline
formlabs formlabs.com hardware Formlabs
markforged markforged.com hardware Markforged
arcadia arcadia.com climate Arcadia
redwoodmaterials redwoodmaterials.com climate Redwood Materials
cfsenergy cfs.energy energy Commonwealth Fusion Systems
grafanalabs grafana.com devtools Grafana Labs
mapbox mapbox.com software Mapbox
niantic nianticlabs.com gaming Niantic
scopely scopely.com gaming Scopely
bungie bungie.net gaming Bungie
remotecom remote.com hr-tech Remote
justworks justworks.com hr-tech Justworks
greenhouse greenhouse.com hr-tech Greenhouse
opendoor opendoor.com real-estate Opendoor
project44 project44.com logistics project44
shippo goshippo.com logistics Shippo
sweetgreen sweetgreen.com food Sweetgreen
squarespacecareers squarespace.com software Squarespace
abnormalsecurity abnormalsecurity.com cybersecurity Abnormal Security
arcticwolf arcticwolf.com cybersecurity Arctic Wolf
axon axon.com hardware Axon
billcom bill.com fintech BILL
bitgo bitgo.com crypto BitGo
blockchaincapital blockchain.capital crypto Blockchain Capital
c3iot c3.ai ai C3 AI
celonis celonis.com software Celonis
chronosphere chronosphere.io devtools Chronosphere
cribl cribl.io devtools Cribl
dataiku dataiku.com ai Dataiku
datarobot datarobot.com ai DataRobot
discordapp discord.com social Discord
dropboxcareers dropbox.com software Dropbox
egnyte egnyte.com software Egnyte
envoy envoy.com software Envoy
everlaw everlaw.com legal Everlaw
figure figure.com fintech Figure
gitguardian gitguardian.com cybersecurity GitGuardian
gleanwork glean.com ai Glean
gofundmecareers gofundme.com nonprofit GoFundMe
hightouch hightouch.com data-analytics Hightouch
honor joinhonor.com healthcare Honor
iterable iterable.com marketing-tech Iterable
kong konghq.com devtools Kong
labelbox labelbox.com ai Labelbox
lacework lacework.com cybersecurity Lacework
lucidmotors lucidmotors.com automotive Lucid Motors
moloco moloco.com adtech Moloco
mux mux.com devtools Mux
netskope netskope.com cybersecurity Netskope
nianticlabs nianticlabs.com gaming Niantic
nuna nuna.com healthcare Nuna
oura ouraring.com hardware Oura
pathai pathai.com healthcare PathAI
pinecone pinecone.io ai Pinecone
quora quora.com social Quora
rapid7 rapid7.com cybersecurity Rapid7
rokt rokt.com adtech Rokt
samsaracareers samsara.com hardware Samsara
seismic seismic.com software Seismic
sigmacomputing sigmacomputing.com data-analytics Sigma Computing
smartrent smartrent.com real-estate SmartRent
spoton spoton.com fintech SpotOn
sprinklr sprinklr.com marketing-tech Sprinklr
squareup squareup.com fintech Square
stackadapt stackadapt.com adtech StackAdapt
sumup sumup.com fintech SumUp
tanium tanium.com cybersecurity Tanium
thoughtspot thoughtspot.com data-analytics ThoughtSpot
tonal tonal.com fitness Tonal
traderepublic traderepublic.com fintech Trade Republic
udacity udacity.com education Udacity
vanta vanta.com cybersecurity Vanta
verkada verkada.com hardware Verkada
via ridewithvia.com mobility Via
whatnot whatnot.com marketplace Whatnot
xai x.ai ai xAI
zipline zipline.com logistics Zipline
zipari zipari.com healthcare Zipari
zuora zuora.com software Zuora
agilityrobotics agilityrobotics.com hardware Agility Robotics
alation alation.com data-analytics Alation
algolia algolia.com devtools Algolia
apolloio apollo.io software Apollo.io
appfolio appfolio.com real-estate AppFolio
aptos aptoslabs.com crypto Aptos Labs
attentive attentive.com marketing-tech Attentive
blueorigin blueorigin.com aerospace Blue Origin
bolt bolt.com fintech Bolt
brightwheel mybrightwheel.com education brightwheel
canva canva.com software Canva
cerebras cerebras.net semiconductors Cerebras
cohere cohere.com ai Cohere
crusoe crusoe.ai cloud-infrastructure Crusoe
deepmind deepmind.google ai Google DeepMind
doximity doximity.com healthcare Doximity
dutchie dutchie.com software Dutchie
earnin earnin.com fintech EarnIn
enable enable.com software Enable
gemini2 gemini.com crypto Gemini
gitpod gitpod.io devtools Gitpod
groq groq.com semiconductors Groq
gumgum gumgum.com adtech GumGum
handshake joinhandshake.com education Handshake
hims forhims.com healthcare Hims & Hers
instabase instabase.com ai Instabase
jasper jasper.ai ai Jasper
lambda lambdalabs.com cloud-infrastructure Lambda
liquidity liquidity.com fintech Liquidity
lime li.me mobility Lime
mercury mercury.com fintech Mercury
motive gomotive.com logistics Motive
nerdy nerdy.com education Nerdy
nianticspatial nianticspatial.com software Niantic Spatial
nvidia nvidia.com semiconductors NVIDIA
offchain offchainlabs.com crypto Offchain Labs
pax8 pax8.com software Pax8
peerspace peerspace.com marketplace Peerspace
pilot pilot.com fintech Pilot
podium podium.com software Podium
qualia qualia.com real-estate Qualia
quantcast quantcast.com adtech Quantcast
ramp ramp.com fintech Ramp
runway runwayml.com ai Runway
sardine sardine.ai fintech Sardine
servicetitan servicetitan.com software ServiceTitan
shieldai shield.ai aerospace Shield AI
singlestore singlestore.com data-analytics SingleStore
skillz skillz.com gaming Skillz
spring springhealth.com healthcare Spring Health
stability stability.ai ai Stability AI
tebra tebra.com healthcare Tebra
together together.ai ai Together AI
truveta truveta.com healthcare Truveta
turo turo.com mobility Turo
unqork unqork.com software Unqork
upgrade upgrade.com fintech Upgrade
vast vastdata.com cloud-infrastructure VAST Data
weightsandbiases wandb.ai ai Weights & Biases
wellsky wellsky.com healthcare WellSky
yext yext.com marketing-tech Yext
zenbusiness zenbusiness.com software ZenBusiness
`,
  lever: `
palantir palantir.com software Palantir
spotify spotify.com media Spotify
netflix netflix.com media Netflix
plaid plaid.com fintech Plaid
aircall aircall.io software Aircall
attentive attentive.com marketing-tech Attentive
brightwheel mybrightwheel.com education brightwheel
canva canva.com software Canva
greenlight greenlight.com fintech Greenlight
mistral mistral.ai ai Mistral AI
rover rover.com marketplace Rover
whoop whoop.com fitness WHOOP
wealthsimple wealthsimple.com fintech Wealthsimple
kraken kraken.com crypto Kraken
binance binance.com crypto Binance
toptal toptal.com hr-tech Toptal
sonder sonder.com hospitality Sonder
outreach outreach.io software Outreach
quora quora.com social Quora
zoox zoox.com automotive Zoox
verkada verkada.com hardware Verkada
figure figure.com fintech Figure
neuralink neuralink.com medtech Neuralink
shieldai shield.ai aerospace Shield AI
doctolib doctolib.fr healthcare Doctolib
pigment pigment.com software Pigment
upwork upwork.com marketplace Upwork
yelp yelp.com marketplace Yelp
lever lever.co hr-tech Lever
eventbrite eventbrite.com entertainment Eventbrite
grubhub grubhub.com food Grubhub
ro ro.co healthcare Ro
zeta zetaglobal.com marketing-tech Zeta Global
sprinklr sprinklr.com marketing-tech Sprinklr
atlassian atlassian.com software Atlassian
shopify shopify.com ecommerce Shopify
dnb dnb.com data-analytics Dun & Bradstreet
coursera coursera.org education Coursera
cloudflare cloudflare.com cloud-infrastructure Cloudflare
gopuff gopuff.com ecommerce Gopuff
blend blend.com fintech Blend
anyscale anyscale.com ai Anyscale
applied appliedintuition.com automotive Applied Intuition
arcadia arcadia.com climate Arcadia
bigcommerce bigcommerce.com ecommerce BigCommerce
boxed boxed.com ecommerce Boxed
clear clearme.com software CLEAR
color color.com healthcare Color
crunchyroll crunchyroll.com media Crunchyroll
cuemath cuemath.com education Cuemath
dataminr dataminr.com ai Dataminr
dialpad dialpad.com software Dialpad
discord discord.com social Discord
dremio dremio.com data-analytics Dremio
endpointclosing endpointclosing.com real-estate Endpoint
eightsleep eightsleep.com consumer Eight Sleep
elevenlabs elevenlabs.io ai ElevenLabs
fanatics fanatics.com ecommerce Fanatics
fetch fetch.com consumer Fetch
gemini gemini.com crypto Gemini
highspot highspot.com software Highspot
hive hivemapper.com software Hive
imbue imbue.com ai Imbue
jumpcloud jumpcloud.com cybersecurity JumpCloud
kiva kiva.org nonprofit Kiva
lucidworks lucidworks.com software Lucidworks
matterport matterport.com software Matterport
metabase metabase.com data-analytics Metabase
mindbody mindbodyonline.com fitness Mindbody
nimblerx nimblerx.com healthcare NimbleRx
nium nium.com fintech Nium
octoenergy octopus.energy energy Octopus Energy
offerpad offerpad.com real-estate Offerpad
ottertune ottertune.com data-analytics OtterTune
paytm paytm.com fintech Paytm
pinterest pinterest.com social Pinterest
quizlet quizlet.com education Quizlet
razorpay razorpay.com fintech Razorpay
saltsecurity salt.security cybersecurity Salt Security
swiggy swiggy.com food Swiggy
teachable teachable.com education Teachable
tide tide.co fintech Tide
tradeshift tradeshift.com software Tradeshift
uber uber.com mobility Uber
unacademy unacademy.com education Unacademy
voleon voleon.com fintech Voleon
whatnot whatnot.com marketplace Whatnot
zepto zeptonow.com ecommerce Zepto
cred cred.club fintech CRED
meesho meesho.com ecommerce Meesho
phonepe phonepe.com fintech PhonePe
groww groww.in fintech Groww
jupiter jupiter.money fintech Jupiter
sharechat sharechat.com social ShareChat
freshworks freshworks.com software Freshworks
postman postman.com devtools Postman
browserstack browserstack.com devtools BrowserStack
hasura hasura.io devtools Hasura
chargebee chargebee.com fintech Chargebee
`,
  ashby: `
openai openai.com ai OpenAI
ramp ramp.com fintech Ramp
notion notion.so software Notion
linear linear.app software Linear
deel deel.com hr-tech Deel
vanta vanta.com cybersecurity Vanta
retool retool.com devtools Retool
zapier zapier.com software Zapier
replit replit.com devtools Replit
cohere cohere.com ai Cohere
perplexity perplexity.ai ai Perplexity
cursor cursor.com devtools Cursor
mercury mercury.com fintech Mercury
airbyte airbyte.com data-analytics Airbyte
posthog posthog.com data-analytics PostHog
supabase supabase.com devtools Supabase
clerk clerk.com devtools Clerk
resend resend.com devtools Resend
modal modal.com cloud-infrastructure Modal
elevenlabs elevenlabs.io ai ElevenLabs
runway runwayml.com ai Runway
harvey harvey.ai legal Harvey
hebbia hebbia.ai ai Hebbia
glean glean.com ai Glean
sierra sierra.ai ai Sierra
decagon decagon.ai ai Decagon
character character.ai ai Character.AI
pinecone pinecone.io ai Pinecone
langchain langchain.com ai LangChain
lovable lovable.dev ai Lovable
n8n n8n.io software n8n
attio attio.com software Attio
calcom cal.com software Cal.com
dagster dagster.io data-analytics Dagster Labs
sourcegraph sourcegraph.com devtools Sourcegraph
1password 1password.com cybersecurity 1Password
multiverse multiverse.io education Multiverse
alan alan.com insurance Alan
lattice lattice.com hr-tech Lattice
duolingo duolingo.com education Duolingo
snowflake snowflake.com data-analytics Snowflake
plaid plaid.com fintech Plaid
reddit reddit.com social Reddit
quora quora.com social Quora
benchling benchling.com biotech Benchling
watershed watershed.com climate Watershed
abridge abridge.com healthcare Abridge
anysphere cursor.com devtools Anysphere
baseten baseten.co ai Baseten
browserbase browserbase.com devtools Browserbase
cartesia cartesia.ai ai Cartesia
cognition cognition.ai ai Cognition
crusoe crusoe.ai cloud-infrastructure Crusoe
descript descript.com media Descript
docker docker.com devtools Docker
elastic elastic.co data-analytics Elastic
figma figma.com software Figma
fireworks fireworks.ai ai Fireworks AI
hex hex.tech data-analytics Hex
hinge hinge.co social Hinge
huggingface huggingface.co ai Hugging Face
jasper jasper.ai ai Jasper
kraken kraken.com crypto Kraken
lambda lambda.ai cloud-infrastructure Lambda
loom loom.com software Loom
mintlify mintlify.com devtools Mintlify
mistral mistral.ai ai Mistral AI
neon neon.tech data-analytics Neon
nomic nomic.ai ai Nomic
ollama ollama.com ai Ollama
pallet pallet.com hr-tech Pallet
physicalintelligence physicalintelligence.company ai Physical Intelligence
pika pika.art ai Pika
plain plain.com software Plain
railway railway.com cloud-infrastructure Railway
render render.com cloud-infrastructure Render
rippling rippling.com hr-tech Rippling
rogo rogo.ai ai Rogo
scale scale.com ai Scale AI
sentry sentry.io devtools Sentry
shopify shopify.com ecommerce Shopify
skydio skydio.com hardware Skydio
suno suno.com ai Suno
synthesia synthesia.io ai Synthesia
tavus tavus.io ai Tavus
temporal temporal.io devtools Temporal
tines tines.com cybersecurity Tines
turso turso.tech data-analytics Turso
twelvelabs twelvelabs.io ai Twelve Labs
vercel vercel.com devtools Vercel
warp warp.dev devtools Warp
weaviate weaviate.io ai Weaviate
writer writer.com ai Writer
zip ziphq.com software Zip
ashby ashbyhq.com hr-tech Ashby
hightouch hightouch.com data-analytics Hightouch
gem gem.com hr-tech Gem
astronomer astronomer.io data-analytics Astronomer
motherduck motherduck.com data-analytics MotherDuck
prefect prefect.io data-analytics Prefect
fly fly.io cloud-infrastructure Fly.io
convex convex.dev devtools Convex
graphite graphite.dev devtools Graphite
coderabbit coderabbit.ai devtools CodeRabbit
granola granola.ai ai Granola
clay clay.com software Clay
rillet rillet.com fintech Rillet
modern-treasury moderntreasury.com fintech Modern Treasury
column column.com banking Column
increase increase.com fintech Increase
unit unit.co fintech Unit
lithic lithic.com fintech Lithic
bilt bilt.com fintech Bilt Rewards
nerdwallet nerdwallet.com fintech NerdWallet
oscar hioscar.com healthcare Oscar Health
`,
  smartrecruiters: `
BoschGroup bosch.com manufacturing Bosch
Ubisoft2 ubisoft.com gaming Ubisoft
Equinox equinox.com fitness Equinox
ServiceNow servicenow.com software ServiceNow
Experian experian.com data-analytics Experian
WesternDigital westerndigital.com hardware Western Digital
Skechers skechers.com retail Skechers
AveryDennison averydennison.com manufacturing Avery Dennison
DeliveryHero deliveryhero.com food Delivery Hero
Wix2 wix.com software Wix
Visa visa.com fintech Visa
McDonaldsCorporation mcdonalds.com food McDonald's
Sephora sephora.com retail Sephora
Continental continental.com automotive Continental
Adidas adidas.com retail adidas
LVMH lvmh.com retail LVMH
Hilton hilton.com hospitality Hilton
KPMG kpmg.com consulting KPMG
Sodexo sodexo.com hospitality Sodexo
Puma puma.com retail PUMA
Nestle nestle.com food Nestle
SquareInc squareup.com fintech Square
Atlassian atlassian.com software Atlassian
Canva canva.com software Canva
TheNorthFace thenorthface.com retail The North Face
Fossil fossil.com retail Fossil
Ikea ikea.com retail IKEA
Gartner gartner.com consulting Gartner
Zalando zalando.com ecommerce Zalando
Lidl lidl.com retail Lidl
Vodafone vodafone.com telecom Vodafone
Allianz allianz.com insurance Allianz
Swarovski swarovski.com retail Swarovski
Unilever unilever.com consumer Unilever
Siemens siemens.com manufacturing Siemens
SiemensEnergy siemens-energy.com energy Siemens Energy
Michelin michelin.com automotive Michelin
Renault renault.com automotive Renault
Bayer bayer.com pharma Bayer
Boehringer boehringer-ingelheim.com pharma Boehringer Ingelheim
`,
  workable: `
huggingface huggingface.co ai Hugging Face
toggl toggl.com software Toggl
taxfix taxfix.de fintech Taxfix
preply preply.com education Preply
semrush semrush.com marketing-tech Semrush
printful printful.com ecommerce Printful
gorgias gorgias.com software Gorgias
kpler kpler.com data-analytics Kpler
yassir yassir.com mobility Yassir
hotjar hotjar.com data-analytics Hotjar
typeform typeform.com software Typeform
doist doist.com software Doist
mural mural.co software Mural
pipedrive pipedrive.com software Pipedrive
personio personio.com hr-tech Personio
bolt bolt.eu mobility Bolt
n26 n26.com banking N26
remote remote.com hr-tech Remote
blueground theblueground.com real-estate Blueground
skroutz skroutz.gr ecommerce Skroutz
workable workable.com hr-tech Workable
efood e-food.gr food efood
beat thebeat.co mobility Beat
hellas-direct hellasdirect.gr insurance Hellas Direct
vivawallet vivawallet.com fintech Viva Wallet
satori satoricyber.com cybersecurity Satori
wolt wolt.com food Wolt
appsflyer appsflyer.com adtech AppsFlyer
mytheresa mytheresa.com ecommerce Mytheresa
ometria ometria.com marketing-tech Ometria
cleo meetcleo.com fintech Cleo
paddle paddle.com fintech Paddle
tradingview tradingview.com fintech TradingView
`,
  recruitee: `
bunq bunq.com banking bunq
channable channable.com ecommerce Channable
tiqets tiqets.com travel Tiqets
bitvavo bitvavo.com crypto Bitvavo
sendcloud sendcloud.com logistics Sendcloud
studocu studocu.com education Studocu
mews mews.com hospitality Mews
lightyear lightyear.com fintech Lightyear
productboard productboard.com software Productboard
mambu mambu.com fintech Mambu
backbase backbase.com fintech Backbase
miro miro.com software Miro
templafy templafy.com software Templafy
otrium otrium.com ecommerce Otrium
catawiki catawiki.com marketplace Catawiki
swapfiets swapfiets.com mobility Swapfiets
fastned fastnedcharging.com energy Fastned
helloprint helloprint.com ecommerce Helloprint
vandebron vandebron.nl energy Vandebron
youngcapital youngcapital.nl hr-tech YoungCapital
`,
  workday: `
nvidia|wd5|NVIDIAExternalCareerSite nvidia.com semiconductors NVIDIA
salesforce|wd12|External_Career_Site salesforce.com software Salesforce
adobe|wd5|external_experienced adobe.com software Adobe
intel|wd1|External intel.com semiconductors Intel
walmart|wd5|WalmartExternal walmart.com retail Walmart
target|wd5|targetcareers target.com retail Target
mastercard|wd1|CorporateCareers mastercard.com fintech Mastercard
paypal|wd1|jobs paypal.com fintech PayPal
dell|wd1|External dell.com hardware Dell Technologies
hp|wd5|ExternalCareerSite hp.com hardware HP
boeing|wd1|EXTERNAL_CAREERS boeing.com aerospace Boeing
capitalone|wd12|Capital_One capitalone.com banking Capital One
disney|wd5|disneycareer disney.com entertainment Disney
workday|wd5|Workday workday.com hr-tech Workday
crowdstrike|wd5|crowdstrikecareers crowdstrike.com cybersecurity CrowdStrike
3m|wd1|Search 3m.com manufacturing 3M
pfizer|wd1|PfizerCareers pfizer.com pharma Pfizer
cvshealth|wd1|CVS_Health_Careers cvshealth.com healthcare CVS Health
humana|wd5|Humana_External_Career_Site humana.com healthcare Humana
comcast|wd5|Comcast_Careers comcast.com telecom Comcast
motorolasolutions|wd5|Careers motorolasolutions.com hardware Motorola Solutions
zoom|wd5|Zoom zoom.us software Zoom
broadcom|wd1|External_Career broadcom.com semiconductors Broadcom
amgen|wd1|Careers amgen.com biotech Amgen
gilead|wd1|gileadcareers gilead.com biotech Gilead Sciences
cardinalhealth|wd1|EXT cardinalhealth.com healthcare Cardinal Health
nike|wd1|nke nike.com retail Nike
sony|wd1|SonyGlobalCareers sony.com entertainment Sony
autodesk|wd1|Ext autodesk.com software Autodesk
redhat|wd5|jobs redhat.com software Red Hat
vmware|wd1|VMware vmware.com software VMware
netapp|wd1|NetAppCareers netapp.com cloud-infrastructure NetApp
paloaltonetworks|wd5|External paloaltonetworks.com cybersecurity Palo Alto Networks
snowflake|wd1|Snowflake_Careers snowflake.com data-analytics Snowflake
splunk|wd1|External splunk.com devtools Splunk
fidelity|wd1|FidelityCareers fidelity.com fintech Fidelity Investments
statestreet|wd1|Global statestreet.com banking State Street
bankofamerica|wd1|BofA bankofamerica.com banking Bank of America
morganstanley|wd5|External morganstanley.com banking Morgan Stanley
blackrock|wd1|BlackRock_Professional blackrock.com fintech BlackRock
kraftheinz|wd1|KraftHeinz_Careers kraftheinzcompany.com food Kraft Heinz
generalmills|wd5|General_Mills_Careers generalmills.com food General Mills
pepsico|wd1|PepsiCoGlobal pepsico.com food PepsiCo
cocacola|wd1|coca-cola-careers coca-colacompany.com food The Coca-Cola Company
lowes|wd5|LWS_External_CS lowes.com retail Lowe's
homedepot|wd5|CareerDepot homedepot.com retail The Home Depot
bestbuy|wd5|BestBuy bestbuy.com retail Best Buy
kohls|wd1|kohlscareers kohls.com retail Kohl's
gap|wd1|GAPINC gapinc.com retail Gap Inc.
marriott|wd5|Marriott_Careers marriott.com hospitality Marriott
hyatt|wd5|Hyatt hyatt.com hospitality Hyatt
unitedairlines|wd5|United_External united.com travel United Airlines
alaskaair|wd1|Alaska alaskaair.com travel Alaska Airlines
fedex|wd1|FXE-LAC_External fedex.com logistics FedEx
ups|wd5|UPS ups.com logistics UPS
caterpillar|wd5|CaterpillarCareers caterpillar.com manufacturing Caterpillar
deere|wd5|External johndeere.com manufacturing John Deere
gm|wd5|Careers_GM gm.com automotive General Motors
ford|wd1|FordCareers ford.com automotive Ford
lockheedmartin|wd1|LMCareers lockheedmartin.com aerospace Lockheed Martin
northropgrumman|wd1|Northrop_Grumman_External_Site northropgrumman.com aerospace Northrop Grumman
raytheon|wd5|RTX rtx.com aerospace RTX
geaerospace|wd5|GE_ExternalSite geaerospace.com aerospace GE Aerospace
medtronic|wd1|MedtronicCareers medtronic.com medtech Medtronic
bostonscientific|wd1|BSCI bostonscientific.com medtech Boston Scientific
stryker|wd1|StrykerCareers stryker.com medtech Stryker
abbott|wd5|abbottcareers abbott.com medtech Abbott
baxter|wd1|baxter baxter.com medtech Baxter
elevancehealth|wd1|ANT elevancehealth.com insurance Elevance Health
cigna|wd5|cignacareers thecignagroup.com insurance The Cigna Group
centene|wd5|Centene_External centene.com insurance Centene
travelers|wd5|External travelers.com insurance Travelers
progressive|wd1|Progressive progressive.com insurance Progressive
allstate|wd5|allstate_careers allstate.com insurance Allstate
moodys|wd5|Moodys moodys.com fintech Moody's
spglobal|wd5|SPGI_Careers spglobal.com fintech S&P Global
nasdaq|wd1|Global_External_Site nasdaq.com fintech Nasdaq
intuit|wd1|Intuit intuit.com fintech Intuit
`,
};
