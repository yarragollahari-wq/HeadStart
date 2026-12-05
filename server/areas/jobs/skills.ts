/**
 * Skills dictionary: canonical name | aliases. Matching is synonym-aware (js ↔ javascript, k8s ↔ kubernetes).
 * Entries marked "!" are case-sensitive words that are also everyday English or letters (Go, R, C, Excel, Lean…);
 * they only count when written exactly so, as a standalone token.
 */
const RAW = `
JavaScript|js|ecmascript|es6
TypeScript|ts
Python|python3
Java|java8|java 11|java 17
Kotlin
!Swift|swiftui
Objective-C|objective c|objc
!Go|golang
Rust
!C
C++|cpp
C#|csharp|c sharp
.NET|dotnet|asp.net|.net core
Ruby
Ruby on Rails|rails|ror
PHP|laravel|symfony
Scala
Elixir|erlang
Haskell
Clojure
Perl
Lua
Dart
!R
MATLAB
Julia
Bash|shell scripting|shell|zsh
PowerShell
SQL|t-sql|tsql|pl/sql|plsql
NoSQL
GraphQL
REST APIs|rest|restful|rest api|restful apis
gRPC
WebSockets|websocket
HTML|html5
CSS|css3|sass|scss|less
Tailwind CSS|tailwind|tailwindcss
React|react.js|reactjs
React Native
Next.js|nextjs|next js
Vue.js|vue|vuejs|nuxt
Angular|angularjs
Svelte|sveltekit
Redux
jQuery
Webpack|vite|rollup|esbuild
Node.js|node|nodejs
Express|express.js
NestJS
Django
Flask
FastAPI
Spring Boot|spring|spring framework
Hibernate
Flutter
SwiftUI
Jetpack Compose
Unity|unity3d
Unreal Engine|unreal|ue5|ue4
OpenGL|vulkan|directx|metal api
WebGL|three.js|threejs
WebAssembly|wasm
Electron
PostgreSQL|postgres|psql
MySQL|mariadb
SQLite
Oracle Database|oracle db|oracle
Microsoft SQL Server|sql server|mssql
MongoDB|mongo
Redis
Cassandra
DynamoDB
Elasticsearch|elastic search|opensearch
Snowflake
BigQuery|big query
Redshift
Databricks
ClickHouse
Kafka|apache kafka
RabbitMQ
Apache Spark|spark|pyspark
Hadoop|hdfs|hive
Airflow|apache airflow
dbt|dbt core
Flink|apache flink
ETL|elt
Data Modeling|data modelling|dimensional modeling
Data Warehousing|data warehouse
AWS|amazon web services|ec2|s3|lambda|aws lambda
Azure|microsoft azure
GCP|google cloud|google cloud platform
Docker|containers|containerization
Kubernetes|k8s|eks|gke|aks|helm
Terraform|infrastructure as code|iac|pulumi
Ansible
Puppet
Jenkins
GitHub Actions
GitLab CI|gitlab ci/cd
CI/CD|ci cd|continuous integration|continuous delivery|continuous deployment
Git|github|gitlab|version control
Linux|unix|ubuntu|rhel|centos
Networking|tcp/ip|dns|bgp|routing
Prometheus
Grafana
Datadog
Splunk
New Relic
Observability|monitoring|logging
Microservices|microservice architecture
Distributed Systems
System Design
Serverless
Nginx
Machine Learning|ml|machine-learning
Deep Learning|deep-learning|neural networks
Natural Language Processing|nlp
Computer Vision|cv|image recognition
Large Language Models|llm|llms|large language model|genai|generative ai
Prompt Engineering
Retrieval-Augmented Generation|rag
Reinforcement Learning|rl|rlhf
PyTorch|torch
TensorFlow|keras
JAX
scikit-learn|sklearn|scikit learn
pandas
NumPy|numpy
Hugging Face|huggingface|transformers
LangChain
CUDA
MLOps|ml ops
Statistics|statistical analysis|statistical modeling
A/B Testing|ab testing|experimentation|split testing
Data Analysis|data analytics|analytics
Data Visualization|data viz|dataviz
Tableau
Power BI|powerbi
Looker|lookml
!Excel|microsoft excel|ms excel|spreadsheets|google sheets
VBA
SAS
SPSS
Stata
Forecasting
Algorithms|data structures
Security|cybersecurity|information security|infosec
Penetration Testing|pentesting|pen testing
SIEM
SOC 2|soc2|soc ii
ISO 27001
Identity and Access Management|iam|sso|okta
Cryptography|encryption
Threat Modeling
Incident Response
Vulnerability Management
Embedded Systems|embedded
RTOS
Firmware
FPGA|verilog|vhdl|systemverilog
ASIC
PCB Design|pcb|altium
CAD|solidworks|autocad|catia|creo|fusion 360
Robotics|ros
Selenium
Cypress
Playwright
Jest|mocha|vitest
JUnit|testng
Test Automation|automated testing
Unit Testing|tdd|test driven development
Agile|scrum|kanban
Jira|confluence
Figma
Sketch
Adobe XD
Adobe Photoshop|photoshop
Adobe Illustrator|illustrator
Adobe InDesign|indesign
Adobe After Effects|after effects
Adobe Premiere Pro|premiere pro|premiere
Adobe Creative Suite|adobe creative cloud|creative cloud
Blender
Maya|autodesk maya
Houdini
Cinema 4D|c4d
Prototyping|wireframing|wireframes
User Research|ux research|usability testing
Interaction Design|ux design|ui design|ui/ux|ux/ui
Design Systems|design system
Typography
Branding|brand identity
Accessibility|wcag|a11y
Product Management|product strategy|roadmapping|product roadmap
Product Discovery
User Stories|requirements gathering
Stakeholder Management
Project Management|pmp|project planning
Program Management
Salesforce|sfdc|salesforce.com
HubSpot
Marketo
Zendesk
Intercom
ServiceNow
SAP|sap erp|s/4hana
Oracle NetSuite|netsuite
Workday
QuickBooks
Xero
Google Analytics|ga4|google analytics 4
Google Ads|adwords|google adwords
Meta Ads|facebook ads|instagram ads
SEO|search engine optimization
SEM|search engine marketing|ppc|paid search
Content Marketing|content strategy
Copywriting
Email Marketing|lifecycle marketing|crm marketing|klaviyo|mailchimp
Social Media Marketing|social media
Marketing Automation
Demand Generation
Account-Based Marketing|abm
Public Relations|pr|media relations
Market Research
Brand Management
Growth Marketing|growth hacking
B2B Sales|b2b
SaaS Sales|saas
Enterprise Sales
Lead Generation|prospecting|outbound
Cold Calling
Negotiation
Account Management
Customer Success
CRM|customer relationship management
Pipeline Management|forecasting pipeline
Solution Selling|consultative selling|meddic|meddpicc|challenger sale
Customer Service|customer support|customer care
Technical Support|troubleshooting|help desk
Communication|communication skills|verbal communication|written communication
Leadership|people management|team leadership
Mentoring|coaching
Problem Solving|problem-solving
Financial Modeling|financial modelling
Financial Analysis
FP&A|financial planning and analysis|fp a
Accounting|bookkeeping
GAAP|us gaap
IFRS
Auditing|audit
Tax|taxation|tax preparation
Accounts Payable|ap
Accounts Receivable|ar
Payroll
Budgeting
Valuation|dcf
Bloomberg Terminal|bloomberg
Risk Management
Compliance|regulatory compliance
AML|anti-money laundering|kyc
Underwriting
Supply Chain Management|supply chain
Procurement|purchasing|sourcing
Logistics
Inventory Management|inventory control
Warehouse Management|wms
Forklift|forklift certification
CDL|commercial driver's license|class a cdl
Six Sigma|lean six sigma
!Lean|lean manufacturing
Quality Assurance|qa
Quality Control|qc
ISO 9001
GMP|good manufacturing practice
Root Cause Analysis|rca
Process Improvement|continuous improvement|kaizen
Operations Management
Microsoft Office|ms office|office 365|microsoft 365
Microsoft Word|ms word
PowerPoint|google slides
Data Entry
Scheduling|calendar management
Recruiting|talent acquisition|sourcing candidates
Applicant Tracking Systems|ats|greenhouse|lever|workday recruiting
Employee Relations
HRIS
Onboarding
Compensation|total rewards
Training|training and development|learning and development
Patient Care
Registered Nurse|rn license|rn
BLS|basic life support
ACLS|advanced cardiac life support
PALS
CPR
Epic|epic emr|epic systems
Cerner
EMR|ehr|electronic medical records|electronic health records
Medication Administration
Phlebotomy
Vital Signs
Triage
Critical Care|icu
Emergency Medicine|emergency room
Telemetry
Wound Care
Case Management
HIPAA
Medical Terminology
Medical Coding|icd-10|cpt coding|icd10
Medical Billing
Clinical Research|clinical trials|gcp guidelines
Pharmacology
Infection Control
Mental Health|behavioral health
Teaching|instruction
Curriculum Development|curriculum design
Classroom Management
Lesson Planning
Special Education|iep
Tutoring
Instructional Design|elearning|e-learning|articulate storyline
Lab Techniques|pcr|cell culture|western blot|elisa
Bioinformatics
Molecular Biology
Chemistry
Biology
Legal Research
Contract Drafting|contract negotiation|contracts
Litigation
Corporate Law
Intellectual Property|ip law|patents
Food Safety|servsafe
Cooking|culinary
Point of Sale|pos
Cash Handling
Merchandising|visual merchandising
Retail Sales
Hospitality
Event Planning|event management
Video Editing|final cut pro|davinci resolve
Photography
Writing|editing|proofreading
Technical Writing|documentation
Translation|localization
Spanish|bilingual spanish
French
German
Mandarin|chinese
Japanese
Blockchain|web3|ethereum|smart contracts|solidity
`;

export type SkillDef = { name: string; aliases: string[]; caseSensitive: boolean };
export const SKILLS: SkillDef[] = RAW.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
  const cs = l.startsWith("!"); const parts = (cs ? l.slice(1) : l).split("|").map((x) => x.trim()).filter(Boolean);
  return { name: parts[0]!, aliases: parts, caseSensitive: cs };
});

/** Normalisation used on both sides of a skill comparison. */
export const normSkill = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
const ALIAS = new Map<string, string>(); // normalised alias → canonical name (case-insensitive entries)
const CASED = new Map<string, string>(); // exact token → canonical (case-sensitive entries)
for (const s of SKILLS) for (const a of s.aliases) {
  if (s.caseSensitive && a === s.name) CASED.set(a, s.name);
  else ALIAS.set(normSkill(a), s.name);
}
// Aliases that are too ambiguous to find in free text (they still resolve when a user types them).
const TEXT_SKIP = new Set(["mental health", "problem solving", "rest", "ts", "node", "spring", "shell", "ml", "cv", "rl", "pr", "ap", "ar", "ats", "hive", "lambda", "audit", "tax", "sourcing", "purchasing", "editing", "writing", "training", "teaching", "instruction", "monitoring", "logging", "analytics", "containers", "routing", "contracts", "coaching", "mentoring", "leadership", "communication", "illustrator", "premiere", "less", "sketch", "maya", "epic", "lever", "greenhouse", "workday", "rails", "spark", "security", "biology", "chemistry", "hospitality", "cooking", "scheduling", "onboarding", "compensation", "triage", "telemetry", "compliance", "recruiting", "networking", "embedded", "outbound", "pals", "pos", "oracle", "unity", "shell", "express", "electron", "metal api", "flask", "julia", "go", "swift", "excel", "lean", "c", "r"]);
const MAX_WORDS = 4;

/** Canonical name for a user-typed skill (unknown skills are kept as typed, trimmed). */
export function canonicalSkill(s: string): string {
  const t = s.trim();
  return CASED.get(t) ?? ALIAS.get(normSkill(t)) ?? t;
}
/** Key used for set comparisons. */
export const skillKey = (s: string) => normSkill(canonicalSkill(s));

/** Find dictionary skills in free text, in order of first appearance. */
export function extractSkills(text: string, opts: { loose?: boolean } = {}): string[] {
  const found = new Map<string, number>();
  const lower = text.toLowerCase().replace(/[’']/g, "");
  const words = lower.split(/[^a-z0-9+#./-]+/).map((w) => w.replace(/^[./-]+|[./-]+$/g, "")).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(MAX_WORDS, words.length - i); n >= 1; n--) {
      const phrase = words.slice(i, i + n).join(" ");
      const canon = ALIAS.get(phrase);
      if (!canon) continue;
      if (!opts.loose && TEXT_SKIP.has(phrase)) continue;
      if (!found.has(canon)) found.set(canon, i);
      break;
    }
  }
  // Case-sensitive entries: standalone tokens written exactly so.
  for (const [tok, canon] of CASED) {
    if (found.has(canon)) continue;
    const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let re: RegExp;
    if (tok.length === 1) re = new RegExp(`(?<![A-Za-z0-9#+-]|Series |Plan |Vitamin |Grade |Level )${esc}(?=\\s*[,/;)]|\\s+(?:and|or)\\s)(?![+#])`);
    else if (tok === "Go") re = /(?<![A-Za-z-])Go(?=\s*[,/;)])(?![- ]to)/;
    else re = new RegExp(`(?<![A-Za-z])${esc}(?![A-Za-z])`);
    const m = re.exec(text);
    if (m) found.set(canon, words.length + m.index);
  }
  return [...found.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
}
