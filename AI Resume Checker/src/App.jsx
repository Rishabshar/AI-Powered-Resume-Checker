import React, { useState, useEffect } from 'react';
import { SignedIn, SignedOut, SignInButton, SignUpButton, UserButton } from '@clerk/clerk-react';

// ─── Gemini API (Paid Tier) ───────────────────────────────────────────────────

async function analyzeResumeWithGemini(file, jobDescription) {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('Gemini API key not found. Add VITE_GEMINI_API_KEY to your .env.local file.');
  }

  const fileBase64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const mimeType = file.type || 'application/pdf';

  const prompt = `You are a strict and accurate ATS (Applicant Tracking System) expert and resume evaluator.

Carefully read the uploaded resume${jobDescription ? ' and the job description below' : ''} and evaluate it honestly.
${jobDescription ? `\nJOB DESCRIPTION:\n${jobDescription}\n` : ''}
Score the resume on these 4 criteria (each 0-100):
- overall: weighted average of all four scores
- ats: how well the resume is structured and formatted for ATS parsing (keywords, headers, readability)
- skills: how well the candidate skills match ${jobDescription ? 'the job requirements' : 'industry standards for their field'}
- experience: quality and relevance of work experience (quantified achievements, job titles, duration)
- education: relevance of education background to ${jobDescription ? 'this role' : 'their field'}

SCORING RULES — follow these strictly:
- A fresh graduate with 1 internship should score 40-60 overall
- A mid-level professional with 2-3 years experience should score 60-75
- A senior professional with 5+ years and strong keywords should score 75-90
- Only give 90+ if the resume is truly exceptional and matches almost perfectly
- ATS score should be LOW (30-50) if resume has poor formatting, missing sections, or no keywords
- Skills score depends entirely on what is actually written — do not assume skills not mentioned
- Every resume MUST get a unique score based on its actual content — never reuse the same numbers

Also generate score improvement suggestions grouped into 3 priority levels:
- quickWins: 3 changes the candidate can make TODAY that will immediately boost their score (e.g. add missing keywords, fix formatting, add a summary section)
- mediumTerm: 3 improvements that take some effort but will significantly improve the resume (e.g. quantify achievements, add certifications, restructure experience section)
- longTerm: 3 strategic career moves or skills to acquire over weeks/months that will raise their score considerably (e.g. build portfolio projects, get certified, gain more experience in specific areas)

Each suggestion must include:
- action: a short title (max 6 words)
- detail: specific explanation of what to do and why it helps
- impact: estimated score boost like "+5-10 points" or "+3-8 points"
- category: one of "ats", "skills", "experience", "education"

Respond with ONLY a valid JSON object. No explanation. No markdown. No code fences. Use only straight double quotes:
{
  "overall": <integer 0-100>,
  "ats": <integer 0-100>,
  "skills": <integer 0-100>,
  "experience": <integer 0-100>,
  "education": <integer 0-100>,
  "feedback": [
    "<specific observation about THIS resume>",
    "<specific observation about THIS resume>",
    "<specific observation about THIS resume>",
    "<specific observation about THIS resume>"
  ],
  "jobMatches": [
    "<realistic job title matching THIS candidate level>",
    "<realistic job title matching THIS candidate level>",
    "<realistic job title matching THIS candidate level>"
  ],
  "matchedKeywords": ["<actual keyword found in THIS resume>"],
  "missingKeywords": ["<important keyword NOT found in THIS resume>"],
  "improvements": {
    "quickWins": [
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" },
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" },
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" }
    ],
    "mediumTerm": [
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" },
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" },
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" }
    ],
    "longTerm": [
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" },
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" },
      { "action": "<short title>", "detail": "<specific what and why>", "impact": "<+X-Y points>", "category": "<ats|skills|experience|education>" }
    ]
  }
}`;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [
            { inline_data: { mime_type: mimeType, data: fileBase64 } },
            { text: prompt }
          ]
        }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json'
        }
      })
    }
  );

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error?.message || `API error ${response.status}`);
  }

  const data = await response.json();

  const candidate = data.candidates?.[0];
  if (!candidate) throw new Error('No response from Gemini. Check your API key and billing.');

  const finishReason = candidate.finishReason;
  if (finishReason === 'SAFETY') throw new Error('Response blocked by Gemini safety filters.');
  if (finishReason === 'RECITATION') throw new Error('Response blocked due to recitation policy.');
  if (finishReason === 'MAX_TOKENS') throw new Error('Response was cut off. Please try again.');

  const rawText = candidate.content?.parts?.[0]?.text || '';
  if (!rawText.trim()) throw new Error('Gemini returned an empty response. Please try again.');

  // ── Multi-strategy JSON extraction with smart quote handling ──
  const tryParseJSON = (text) => {
    try { return JSON.parse(text.trim()); } catch (_) {}
    try {
      const stripped = text.replace(/```json/gi, '').replace(/```/gi, '').trim();
      return JSON.parse(stripped);
    } catch (_) {}
    try {
      const straightened = text
        .replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'")
        .replace(/```json/gi, '').replace(/```/gi, '').trim();
      return JSON.parse(straightened);
    } catch (_) {}
    try {
      const start = text.indexOf('{'); const end = text.lastIndexOf('}');
      if (start !== -1 && end !== -1 && end > start) {
        return JSON.parse(text.slice(start, end + 1)
          .replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'"));
      }
    } catch (_) {}
    try {
      const fixed = text
        .replace(/```json/gi, '').replace(/```/gi, '')
        .replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'")
        .replace(/,\s*}/g, '}').replace(/,\s*]/g, ']').trim();
      const start = fixed.indexOf('{'); const end = fixed.lastIndexOf('}');
      if (start !== -1 && end !== -1) return JSON.parse(fixed.slice(start, end + 1));
    } catch (_) {}
    return null;
  };

  const parsed = tryParseJSON(rawText);
  if (!parsed) throw new Error('Could not parse AI response. Please try again.');
  if (typeof parsed.overall !== 'number') throw new Error('AI response is missing required fields. Please try again.');

  return parsed;
}

// ─── Category color helper ────────────────────────────────────────────────────

function categoryBadge(cat) {
  const map = {
    ats:        { label: 'ATS',        cls: 'bg-green-500/20 text-green-300 border-green-500/30' },
    skills:     { label: 'Skills',     cls: 'bg-blue-500/20 text-blue-300 border-blue-500/30' },
    experience: { label: 'Experience', cls: 'bg-purple-500/20 text-purple-300 border-purple-500/30' },
    education:  { label: 'Education',  cls: 'bg-orange-500/20 text-orange-300 border-orange-500/30' },
  };
  const { label, cls } = map[cat] || { label: cat, cls: 'bg-white/10 text-gray-300 border-white/20' };
  return <span className={`text-xs px-2 py-0.5 rounded-full border ${cls}`}>{label}</span>;
}

// ─── Improvement Card ─────────────────────────────────────────────────────────

function ImprovementCard({ item, index }) {
  return (
    <div className="bg-white/5 border border-white/10 rounded-2xl p-5 hover:bg-white/10 transition-all">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="flex items-center gap-2">
          <span className="text-white/40 text-xs font-mono">{String(index + 1).padStart(2, '0')}</span>
          <p className="font-bold text-white text-sm">{item.action}</p>
        </div>
        <span className="text-xs font-bold text-green-400 bg-green-500/10 border border-green-500/20 px-2 py-0.5 rounded-full whitespace-nowrap flex-shrink-0">
          {item.impact}
        </span>
      </div>
      <p className="text-gray-300 text-xs leading-relaxed mb-3">{item.detail}</p>
      {categoryBadge(item.category)}
    </div>
  );
}

// ─── Improvements Section ─────────────────────────────────────────────────────

function ImprovementsSection({ improvements }) {
  const [activeTab, setActiveTab] = useState('quickWins');

  if (!improvements) return null;

  const tabs = [
    {
      key: 'quickWins',
      label: 'Quick wins',
      emoji: '⚡',
      desc: 'Do today',
      color: 'from-yellow-500 to-orange-500',
      activeCls: 'bg-yellow-500/20 border-yellow-500/50 text-yellow-300',
      inactiveCls: 'border-white/10 text-gray-400 hover:border-white/30 hover:text-white',
    },
    {
      key: 'mediumTerm',
      label: 'Medium term',
      emoji: '📈',
      desc: 'This week',
      color: 'from-blue-500 to-purple-500',
      activeCls: 'bg-blue-500/20 border-blue-500/50 text-blue-300',
      inactiveCls: 'border-white/10 text-gray-400 hover:border-white/30 hover:text-white',
    },
    {
      key: 'longTerm',
      label: 'Long term',
      emoji: '🚀',
      desc: 'Next months',
      color: 'from-purple-500 to-pink-500',
      activeCls: 'bg-purple-500/20 border-purple-500/50 text-purple-300',
      inactiveCls: 'border-white/10 text-gray-400 hover:border-white/30 hover:text-white',
    },
  ];

  const activeItems = improvements[activeTab] || [];
  const activeTabData = tabs.find(t => t.key === activeTab);

  return (
    <div className="max-w-6xl mx-auto mt-12">
      <div className="bg-white/10 backdrop-blur-xl rounded-3xl p-8 border border-white/20">

        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 bg-gradient-to-r from-green-500 to-blue-500 rounded-xl flex items-center justify-center text-lg">
            📋
          </div>
          <div>
            <h3 className="text-2xl font-black">How to increase your score</h3>
            <p className="text-gray-400 text-sm">Personalized suggestions based on your resume analysis</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-3 mb-6 flex-wrap">
          {tabs.map(tab => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-semibold transition-all duration-200 ${
                activeTab === tab.key ? tab.activeCls : tab.inactiveCls
              }`}
            >
              <span>{tab.emoji}</span>
              <span>{tab.label}</span>
              <span className={`text-xs opacity-60 hidden sm:inline`}>— {tab.desc}</span>
              <span className="ml-1 text-xs bg-white/10 px-1.5 py-0.5 rounded-full">
                {(improvements[tab.key] || []).length}
              </span>
            </button>
          ))}
        </div>

        {/* Tab description */}
        <div className={`mb-5 p-3 rounded-xl bg-gradient-to-r ${activeTabData.color} bg-opacity-10 border border-white/10`}>
          <p className="text-xs text-white/70">
            {activeTab === 'quickWins' && '⚡ These are the fastest changes you can make right now — low effort, immediate impact on your ATS score.'}
            {activeTab === 'mediumTerm' && '📈 These improvements require some effort but will significantly strengthen your resume over the next few days.'}
            {activeTab === 'longTerm' && '🚀 Strategic investments in your skills and experience that will substantially boost your score over the coming months.'}
          </p>
        </div>

        {/* Cards grid */}
        <div className="grid md:grid-cols-3 gap-4">
          {activeItems.map((item, i) => (
            <ImprovementCard key={i} item={item} index={i} />
          ))}
        </div>

        {/* Potential score boost summary */}
        <div className="mt-6 pt-5 border-t border-white/10 flex flex-wrap gap-4 items-center justify-between">
          <p className="text-xs text-gray-400">
            Implementing all suggestions could raise your score significantly. Start with Quick Wins for the fastest results.
          </p>
          <div className="flex items-center gap-2 text-sm font-semibold text-green-400">
            <span>Current score:</span>
            <span className="bg-green-500/10 border border-green-500/20 px-3 py-1 rounded-full">
              {improvements._overall || '—'} / 100
            </span>
          </div>
        </div>

      </div>
    </div>
  );
}

// ─── Navbar ───────────────────────────────────────────────────────────────────

function Navbar() {
  const [openNav, setOpenNav] = useState(false);

  useEffect(() => {
    const handleResize = () => window.innerWidth >= 1024 && setOpenNav(false);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return (
    <>
      <nav className="fixed top-0 left-0 right-0 z-50 bg-white/10 backdrop-blur-xl border-b border-white/20">
        <div className="container mx-auto px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="text-2xl md:text-3xl font-black bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
              AI<span className="text-white">Resume</span>Score
            </div>
            <div className="flex items-center space-x-4">
              <SignedOut>
                <SignInButton mode="modal">
                  <button className="px-6 py-2 text-sm font-semibold text-white border border-white/30 rounded-xl backdrop-blur-sm hover:bg-white/10 hover:border-white/50 transition-all duration-300">
                    Sign In
                  </button>
                </SignInButton>
                <SignUpButton mode="modal">
                  <button className="bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700 text-white font-bold px-8 py-2 rounded-xl text-sm shadow-xl hover:shadow-2xl transform hover:-translate-y-0.5 transition-all duration-300">
                    Get Started
                  </button>
                </SignUpButton>
              </SignedOut>
              <SignedIn>
                <UserButton appearance={{ elements: { avatarBox: "w-10 h-10" } }} />
              </SignedIn>
              <button className="lg:hidden p-2 ml-2" onClick={() => setOpenNav(!openNav)}>
                <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            </div>
          </div>
          {openNav && (
            <div className="lg:hidden mt-4 pt-4 border-t border-white/20">
              <div className="flex flex-col space-y-3 pb-4">
                <SignedOut>
                  <SignInButton mode="modal">
                    <button className="w-full text-left px-4 py-3 bg-white/10 backdrop-blur-sm rounded-xl border border-white/30 hover:bg-white/20 transition-all">Sign In</button>
                  </SignInButton>
                  <SignUpButton mode="modal">
                    <button className="w-full bg-gradient-to-r from-blue-500 to-purple-600 text-white font-bold py-3 px-4 rounded-xl transition-all">Get Started</button>
                  </SignUpButton>
                </SignedOut>
                <SignedIn>
                  <div className="px-4 py-2">
                    <UserButton appearance={{ elements: { avatarBox: "w-10 h-10" } }} />
                  </div>
                </SignedIn>
              </div>
            </div>
          )}
        </div>
      </nav>
      {openNav && (
        <div className="lg:hidden fixed inset-0 bg-black/50 z-40" onClick={() => setOpenNav(false)} />
      )}
    </>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────

function App() {
  const [score, setScore] = useState(null);
  const [file, setFile] = useState(null);
  const [jobDescription, setJobDescription] = useState('');
  const [showJD, setShowJD] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleAnalyze = async () => {
    if (!file) return;
    setError('');
    setLoading(true);
    setScore(null);
    try {
      const result = await analyzeResumeWithGemini(file, jobDescription);
      // Attach overall score to improvements for display in the section footer
      if (result.improvements) result.improvements._overall = result.overall;
      setScore(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setScore(null); setFile(null);
    setJobDescription(''); setShowJD(false); setError('');
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-900 via-purple-900 to-pink-900 text-white overflow-hidden pt-24">
      <Navbar />
      <div className="container mx-auto px-6 py-12">

        {/* Hero */}
        <div className="text-center mb-16">
          <h1 className="text-5xl md:text-7xl font-black bg-gradient-to-r from-blue-400 to-purple-500 bg-clip-text text-transparent mb-6">
            AI Resume Scorer
          </h1>
          <p className="text-xl md:text-2xl text-gray-300 max-w-2xl mx-auto">
            Upload your resume and get instant AI-powered scoring, ATS compatibility, and job match suggestions.
          </p>
        </div>

        {/* Signed out */}
        <SignedOut>
          <div className="max-w-2xl mx-auto text-center bg-white/10 backdrop-blur-xl rounded-3xl p-12 border border-white/20 shadow-2xl">
            <h2 className="text-3xl font-bold mb-6">Want to check your resume score?</h2>
            <p className="text-xl text-gray-300 mb-8">Sign in or create an account to unlock AI-powered insights, ATS compatibility checks, and job match suggestions.</p>
            <div className="flex flex-col sm:flex-row items-center justify-center space-y-4 sm:space-y-0 sm:space-x-4">
              <SignInButton mode="modal">
                <button className="w-full sm:w-auto px-8 py-3 font-bold text-white border border-white/30 rounded-xl hover:bg-white/10 transition-all duration-300">Sign In</button>
              </SignInButton>
              <SignUpButton mode="modal">
                <button className="w-full sm:w-auto bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700 text-white font-bold px-8 py-3 rounded-xl shadow-xl transition-all duration-300">Create Account</button>
              </SignUpButton>
            </div>
          </div>
        </SignedOut>

        {/* Signed in */}
        <SignedIn>
          {!score ? (
            <div className="max-w-2xl mx-auto">
              <div className="bg-white/10 backdrop-blur-xl rounded-3xl p-10 border border-white/20 shadow-2xl">

                <div className="flex items-center justify-center w-16 h-16 mx-auto mb-6 bg-gradient-to-r from-blue-500 to-purple-600 rounded-2xl">
                  <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>

                {/* File upload */}
                <input type="file" accept=".pdf,.doc,.docx"
                  onChange={e => { setFile(e.target.files[0]); setError(''); }}
                  className="hidden" id="resume-upload" />
                <label htmlFor="resume-upload"
                  className="block w-full p-8 border-2 border-dashed border-white/30 rounded-2xl text-center hover:border-white/50 transition-all duration-300 cursor-pointer bg-white/5 hover:bg-white/10">
                  {file ? (
                    <div>
                      <p className="text-xl font-bold mb-1 text-green-400">✓ {file.name}</p>
                      <p className="text-gray-400 text-sm">{(file.size / 1024).toFixed(1)} KB — click to change</p>
                    </div>
                  ) : (
                    <div>
                      <p className="text-2xl font-bold mb-2">Drop your resume here</p>
                      <p className="text-gray-400">PDF, DOC, DOCX up to 5MB</p>
                    </div>
                  )}
                </label>

                {/* Job description toggle */}
                <div className="mt-5">
                  <button onClick={() => setShowJD(!showJD)}
                    className="flex items-center gap-2 text-sm text-gray-400 hover:text-white transition-colors">
                    <span>{showJD ? '▾' : '▸'}</span>
                    {showJD ? 'Hide' : 'Add'} job description
                    <span className="text-xs bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-500/30">improves accuracy</span>
                  </button>

                  {!showJD && (
                    <div className="mt-3 flex items-start gap-2 p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-xl">
                      <span className="text-yellow-400 text-sm mt-0.5 flex-shrink-0">💡</span>
                      <p className="text-yellow-300 text-xs leading-relaxed">
                        <span className="font-semibold">For a more accurate score,</span> add the job description you are applying for. This helps the AI match your resume against specific requirements, keywords, and skills the employer is looking for.
                      </p>
                    </div>
                  )}

                  {showJD && (
                    <div className="mt-3">
                      <textarea rows={6}
                        placeholder="Paste the job description here for a tailored ATS analysis..."
                        value={jobDescription} onChange={e => setJobDescription(e.target.value)}
                        className="w-full bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-white placeholder-gray-500 text-sm focus:outline-none focus:border-blue-400 transition-colors resize-none" />
                      {jobDescription.trim().length > 50 && (
                        <div className="mt-2 flex items-center gap-2 p-2 bg-green-500/10 border border-green-500/30 rounded-xl">
                          <span className="text-green-400 text-sm flex-shrink-0">✓</span>
                          <p className="text-green-300 text-xs">Job description added — your score will be tailored to this specific role.</p>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {error && (
                  <div className="mt-4 p-4 bg-red-500/20 border border-red-500/40 rounded-xl">
                    <p className="text-red-300 text-sm font-semibold mb-1">Something went wrong</p>
                    <p className="text-red-400 text-xs leading-relaxed">{error}</p>
                  </div>
                )}

                <button onClick={handleAnalyze} disabled={!file || loading}
                  className="w-full mt-6 bg-gradient-to-r from-blue-500 to-purple-600 hover:from-blue-600 hover:to-purple-700 text-white font-bold py-4 px-8 rounded-2xl text-lg shadow-xl hover:shadow-2xl transform hover:-translate-y-1 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none">
                  {loading ? (
                    <div className="flex items-center justify-center gap-3">
                      <svg className="animate-spin w-5 h-5" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      Analyzing with Gemini AI...
                    </div>
                  ) : '🚀 Analyze My Resume'}
                </button>
              </div>
            </div>

          ) : (
            <>
              {/* ── Results grid ── */}
              <div className="grid md:grid-cols-2 gap-12 max-w-6xl mx-auto">

                {/* Left — Score + categories + keywords */}
                <div className="bg-white/10 backdrop-blur-xl rounded-3xl p-10 border border-white/20 row-span-2">
                  <h2 className="text-3xl font-black mb-8 text-center bg-gradient-to-r from-blue-400 to-purple-500 bg-clip-text text-transparent">
                    Overall Score
                  </h2>

                  <div className="w-64 h-64 mx-auto relative">
                    <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                      <path className="text-gray-700 stroke-current fill-transparent" strokeWidth="3"
                        d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                      <path className="stroke-current fill-transparent" strokeWidth="3" strokeLinecap="round"
                        stroke={score.overall >= 80 ? '#4ade80' : score.overall >= 60 ? '#fb923c' : '#f87171'}
                        strokeDasharray={`${score.overall}, 100`}
                        d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                    </svg>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="text-center">
                        <div className="text-5xl font-black bg-gradient-to-r from-green-400 to-blue-500 bg-clip-text text-transparent">{score.overall}</div>
                        <div className="text-xl text-gray-300">/ 100</div>
                        <div className="text-sm text-gray-400 mt-1">
                          {score.overall >= 80 ? '✅ Strong match' : score.overall >= 60 ? '⚠️ Moderate match' : '❌ Weak match'}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 mt-10">
                    {[
                      { label: 'ATS',        value: score.ats,        color: 'from-green-500 to-emerald-600' },
                      { label: 'Skills',     value: score.skills,     color: 'from-blue-500 to-indigo-600' },
                      { label: 'Experience', value: score.experience, color: 'from-purple-500 to-violet-600' },
                      { label: 'Education',  value: score.education,  color: 'from-orange-500 to-red-600' }
                    ].map((item, i) => (
                      <div key={i} className="bg-white/5 p-4 rounded-xl">
                        <div className="flex justify-between items-center mb-2">
                          <span className="font-semibold text-sm">{item.label}</span>
                          <span className="font-black text-xl">{item.value}</span>
                        </div>
                        <div className="w-full bg-white/10 rounded-full h-3">
                          <div className={`bg-gradient-to-r ${item.color} h-3 rounded-full transition-all duration-1000`}
                            style={{ width: `${item.value}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>

                  {(score.matchedKeywords?.length > 0 || score.missingKeywords?.length > 0) && (
                    <div className="mt-8 space-y-5">
                      {score.matchedKeywords?.length > 0 && (
                        <div>
                          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">✓ Matched keywords</p>
                          <div className="flex flex-wrap gap-2">
                            {score.matchedKeywords.map((kw, i) => (
                              <span key={i} className="text-xs bg-green-500/20 text-green-300 px-3 py-1 rounded-full border border-green-500/30">{kw}</span>
                            ))}
                          </div>
                        </div>
                      )}
                      {score.missingKeywords?.length > 0 && (
                        <div>
                          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">✗ Missing keywords</p>
                          <div className="flex flex-wrap gap-2">
                            {score.missingKeywords.map((kw, i) => (
                              <span key={i} className="text-xs bg-red-500/20 text-red-300 px-3 py-1 rounded-full border border-red-500/30">{kw}</span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Right — Feedback + Job Matches */}
                <div>
                  <h3 className="text-2xl font-black mb-6">AI Feedback</h3>
                  <div className="space-y-4 mb-10">
                    {score.feedback.map((tip, i) => (
                      <div key={i} className="bg-white/10 p-5 rounded-2xl backdrop-blur-sm border border-white/20 hover:bg-white/20 transition-all">
                        <div className="flex items-start gap-3">
                          <div className="w-2 h-2 bg-green-400 rounded-full mt-2 flex-shrink-0" />
                          <p className="text-gray-200 leading-relaxed text-sm">{tip}</p>
                        </div>
                      </div>
                    ))}
                  </div>

                  <h3 className="text-2xl font-black mb-6">Job Matches</h3>
                  <div className="space-y-3">
                    {score.jobMatches.map((job, i) => (
                      <div key={i} className="bg-gradient-to-r from-blue-500/20 to-purple-500/20 p-5 rounded-2xl border border-white/20 hover:shadow-2xl hover:-translate-y-1 transition-all">
                        <h4 className="font-bold text-lg mb-1">{job}</h4>
                        <p className="text-gray-300 text-sm">Strong alignment with your resume profile.</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* ── How to increase your score ── */}
              <ImprovementsSection improvements={score.improvements} />

              {/* Reset button */}
              <div className="text-center mt-12">
                <button onClick={handleReset}
                  className="bg-white/20 hover:bg-white/30 text-white font-bold py-4 px-12 rounded-2xl text-lg backdrop-blur-sm border border-white/30 hover:border-white/50 transition-all duration-300">
                  🔄 Analyze Another Resume
                </button>
              </div>
            </>
          )}
        </SignedIn>
      </div>
    </div>
  );
}

export default App;