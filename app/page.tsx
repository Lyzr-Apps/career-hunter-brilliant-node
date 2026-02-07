'use client'

import { useState, useCallback } from 'react'
import { FiUpload, FiAlertCircle, FiMail, FiEdit, FiCheck, FiSearch, FiLoader, FiChevronDown, FiChevronUp, FiExternalLink } from 'react-icons/fi'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import { Skeleton } from '@/components/ui/skeleton'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { uploadFiles, callAIAgent } from '@/lib/aiAgent'

// TypeScript Interfaces based on test responses
interface ResumeFlaw {
  flaw: string
  revised_example: string
}

interface JobMatch {
  company: string
  role: string
  location: string
  stipend: string
  posting_date: string
  hiring_manager: string
  job_url: string
}

interface EmailDraft {
  company: string
  role: string
  recipient_email: string
  subject: string
  body: string
}

interface AnalysisResults {
  resume_flaws: ResumeFlaw[]
  job_matches: JobMatch[]
  email_drafts: EmailDraft[]
}

// Agent IDs
const AGENT_IDS = {
  RESUME_AUDITOR: '6986edd6b4b2d097a3a443ab',
  JOB_DISCOVERY: '6986edf0f5a1ea08fb05f64c',
  EMAIL_DRAFTER: '6986ee0714a9517b94c5d250',
  EMAIL_DELIVERY: '6986ee1ca2547cc9271e7cf5',
}

export default function Home() {
  // Form state
  const [resumeFile, setResumeFile] = useState<File | null>(null)
  const [resumeAssetId, setResumeAssetId] = useState<string>('')
  const [role, setRole] = useState('')
  const [location, setLocation] = useState('')
  const [minStipend, setMinStipend] = useState([15000])
  const [paidOnly, setPaidOnly] = useState(true)

  // Results state
  const [analysisResults, setAnalysisResults] = useState<AnalysisResults | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [uploadingResume, setUploadingResume] = useState(false)

  // Email state
  const [selectedEmails, setSelectedEmails] = useState<Set<number>>(new Set())
  const [sendingEmails, setSendingEmails] = useState(false)
  const [emailSentMessage, setEmailSentMessage] = useState('')
  const [expandedFlaws, setExpandedFlaws] = useState(false)
  const [expandedJobs, setExpandedJobs] = useState<Set<number>>(new Set())

  // File upload handling
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setResumeFile(file)
    setUploadingResume(true)
    setError(null)

    try {
      const uploadResult = await uploadFiles(file)
      if (uploadResult.success && uploadResult.asset_ids.length > 0) {
        setResumeAssetId(uploadResult.asset_ids[0])
      } else {
        setError('Failed to upload resume. Please try again.')
      }
    } catch (err) {
      setError('Error uploading resume')
    } finally {
      setUploadingResume(false)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()

    const file = e.dataTransfer.files[0]
    if (!file) return

    setResumeFile(file)
    setUploadingResume(true)
    setError(null)

    try {
      const uploadResult = await uploadFiles(file)
      if (uploadResult.success && uploadResult.asset_ids.length > 0) {
        setResumeAssetId(uploadResult.asset_ids[0])
      } else {
        setError('Failed to upload resume. Please try again.')
      }
    } catch (err) {
      setError('Error uploading resume')
    } finally {
      setUploadingResume(false)
    }
  }

  // Strip markdown from Resume Auditor response
  const parseResumeAuditorResponse = (rawText: string) => {
    try {
      // Remove markdown code blocks
      let cleaned = rawText.trim()
      if (cleaned.startsWith('```json')) {
        cleaned = cleaned.replace(/^```json\n/, '').replace(/\n```$/, '')
      } else if (cleaned.startsWith('```')) {
        cleaned = cleaned.replace(/^```\n/, '').replace(/\n```$/, '')
      }
      return JSON.parse(cleaned)
    } catch (err) {
      console.error('Failed to parse Resume Auditor response:', err)
      throw new Error('Invalid resume audit response format')
    }
  }

  // Main analysis function
  const handleAnalyzeAndFind = async () => {
    if (!resumeAssetId) {
      setError('Please upload your resume first')
      return
    }
    if (!role.trim()) {
      setError('Please enter the role you are looking for')
      return
    }

    setLoading(true)
    setError(null)
    setAnalysisResults(null)
    setSelectedEmails(new Set())
    setEmailSentMessage('')

    try {
      // Call Resume Auditor
      const resumeAuditPromise = callAIAgent(
        `Analyze this resume for a ${role} position. Identify the top 3 flaws and provide revised examples.`,
        AGENT_IDS.RESUME_AUDITOR,
        { assets: [resumeAssetId] }
      )

      // Call Job Discovery
      const jobSearchPromise = callAIAgent(
        `Find ${role} positions in ${location || 'any'} locations with minimum stipend of ${minStipend[0]} INR${paidOnly ? ', paid positions only' : ''}. Search LinkedIn and Internshala. Include hiring manager names if available.`,
        AGENT_IDS.JOB_DISCOVERY
      )

      // Wait for both to complete
      const [resumeResult, jobResult] = await Promise.all([resumeAuditPromise, jobSearchPromise])

      let resumeFlaws: ResumeFlaw[] = []
      let jobMatches: JobMatch[] = []

      // Process Resume Auditor response (handle markdown-wrapped JSON)
      if (resumeResult.success) {
        try {
          let parsedResume
          if (resumeResult.raw_response) {
            parsedResume = parseResumeAuditorResponse(resumeResult.raw_response)
          } else {
            parsedResume = resumeResult.response
          }

          resumeFlaws = parsedResume.result?.resume_flaws || parsedResume.resume_flaws || []
        } catch (err) {
          console.error('Error parsing resume audit:', err)
        }
      }

      // Process Job Discovery response (clean JSON)
      if (jobResult.success && jobResult.response.result?.job_matches) {
        jobMatches = jobResult.response.result.job_matches
      }

      // If we have jobs, draft emails for each
      let emailDrafts: EmailDraft[] = []
      if (jobMatches.length > 0) {
        const emailPromises = jobMatches.map(job => {
          const hiringManager = job.hiring_manager !== 'Not available' ? job.hiring_manager : 'Hiring Manager'
          return callAIAgent(
            `Draft a cold outreach email for a ${job.role} position at ${job.company}. The hiring manager is ${hiringManager}. The candidate is applying for ${role} with skills from their resume. Use AIDA framework. Keep it professional and concise.`,
            AGENT_IDS.EMAIL_DRAFTER,
            { assets: [resumeAssetId] }
          )
        })

        const emailResults = await Promise.all(emailPromises)
        emailDrafts = emailResults
          .filter(result => result.success)
          .map((result, index) => {
            const draft = result.response.result?.email_drafts?.[0]
            if (draft) {
              return {
                ...draft,
                company: jobMatches[index].company,
                role: jobMatches[index].role,
              }
            }
            // Fallback if email draft fails
            return {
              company: jobMatches[index].company,
              role: jobMatches[index].role,
              recipient_email: 'Not available',
              subject: `Application for ${jobMatches[index].role} at ${jobMatches[index].company}`,
              body: 'Email draft generation failed. Please compose manually.',
            }
          })
      }

      setAnalysisResults({
        resume_flaws: resumeFlaws,
        job_matches: jobMatches,
        email_drafts: emailDrafts,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred during analysis')
    } finally {
      setLoading(false)
    }
  }

  // Email selection
  const toggleEmailSelection = (index: number) => {
    const newSelection = new Set(selectedEmails)
    if (newSelection.has(index)) {
      newSelection.delete(index)
    } else {
      newSelection.add(index)
    }
    setSelectedEmails(newSelection)
  }

  // Send emails
  const handleSendEmails = async () => {
    if (!analysisResults || selectedEmails.size === 0) return

    setSendingEmails(true)
    setEmailSentMessage('')

    try {
      const emailsToSend = Array.from(selectedEmails).map(index => analysisResults.email_drafts[index])

      const sendPromises = emailsToSend.map(email => {
        const message = `Send email to ${email.recipient_email} with subject: ${email.subject}\n\nBody:\n${email.body}`
        return callAIAgent(message, AGENT_IDS.EMAIL_DELIVERY)
      })

      const results = await Promise.all(sendPromises)
      const successCount = results.filter(r => r.success).length

      setEmailSentMessage(`Successfully sent ${successCount} of ${emailsToSend.length} emails`)
      setSelectedEmails(new Set())
    } catch (err) {
      setEmailSentMessage('Failed to send emails. Please try again.')
    } finally {
      setSendingEmails(false)
    }
  }

  const toggleJobExpansion = (index: number) => {
    const newExpanded = new Set(expandedJobs)
    if (newExpanded.has(index)) {
      newExpanded.delete(index)
    } else {
      newExpanded.add(index)
    }
    setExpandedJobs(newExpanded)
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold text-gray-900">Career-Hunter</h1>
            <Badge variant="outline" className="text-sm">Autonomous Job Hunting Platform</Badge>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Sidebar - Preferences Panel */}
          <div className="lg:col-span-3">
            <Card className="sticky top-24">
              <CardHeader>
                <CardTitle className="text-lg">Preferences</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Resume Upload */}
                <div>
                  <Label htmlFor="resume" className="text-sm font-medium mb-2 block">
                    Resume
                  </Label>
                  <div
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                    className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center hover:border-blue-500 transition-colors cursor-pointer"
                    onClick={() => document.getElementById('resume-input')?.click()}
                  >
                    <input
                      id="resume-input"
                      type="file"
                      accept=".pdf,.doc,.docx"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                    {uploadingResume ? (
                      <FiLoader className="mx-auto h-8 w-8 text-gray-400 animate-spin" />
                    ) : (
                      <FiUpload className="mx-auto h-8 w-8 text-gray-400" />
                    )}
                    <p className="mt-2 text-sm text-gray-600">
                      {resumeFile ? resumeFile.name : 'Drop resume here or click to upload'}
                    </p>
                    <p className="text-xs text-gray-500 mt-1">PDF, DOC, DOCX</p>
                  </div>
                </div>

                {/* Role Input */}
                <div>
                  <Label htmlFor="role" className="text-sm font-medium mb-2 block">
                    Role
                  </Label>
                  <Input
                    id="role"
                    type="text"
                    placeholder="e.g., Software Engineer Intern"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-full"
                  />
                </div>

                {/* Location Input */}
                <div>
                  <Label htmlFor="location" className="text-sm font-medium mb-2 block">
                    Location
                  </Label>
                  <Input
                    id="location"
                    type="text"
                    placeholder="e.g., Remote, Bangalore"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full"
                  />
                </div>

                {/* Minimum Stipend Slider */}
                <div>
                  <Label htmlFor="stipend" className="text-sm font-medium mb-2 block">
                    Minimum Stipend: {minStipend[0].toLocaleString()} INR
                  </Label>
                  <Slider
                    id="stipend"
                    min={0}
                    max={50000}
                    step={1000}
                    value={minStipend}
                    onValueChange={setMinStipend}
                    className="w-full"
                  />
                  <div className="flex justify-between text-xs text-gray-500 mt-1">
                    <span>0</span>
                    <span>50K</span>
                  </div>
                </div>

                {/* Paid Only Toggle */}
                <div className="flex items-center justify-between">
                  <Label htmlFor="paid-only" className="text-sm font-medium">
                    Paid Only
                  </Label>
                  <Switch
                    id="paid-only"
                    checked={paidOnly}
                    onCheckedChange={setPaidOnly}
                  />
                </div>

                {/* Analyze Button */}
                <Button
                  onClick={handleAnalyzeAndFind}
                  disabled={loading || uploadingResume || !resumeAssetId || !role.trim()}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white"
                >
                  {loading ? (
                    <>
                      <FiLoader className="mr-2 h-4 w-4 animate-spin" />
                      Analyzing...
                    </>
                  ) : (
                    <>
                      <FiSearch className="mr-2 h-4 w-4" />
                      Analyze & Find Jobs
                    </>
                  )}
                </Button>

                {/* Error Display */}
                {error && (
                  <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                    <p className="text-sm text-red-800 flex items-center">
                      <FiAlertCircle className="mr-2 h-4 w-4" />
                      {error}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Center Panel - Results Display */}
          <div className="lg:col-span-6 space-y-6">
            {/* Resume Audit Card */}
            {loading && !analysisResults && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Resume Analysis</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-4 w-5/6" />
                  </div>
                </CardContent>
              </Card>
            )}

            {analysisResults && analysisResults.resume_flaws.length > 0 && (
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-lg">Resume Analysis</CardTitle>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setExpandedFlaws(!expandedFlaws)}
                    >
                      {expandedFlaws ? <FiChevronUp /> : <FiChevronDown />}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {analysisResults.resume_flaws.map((flaw, index) => (
                      <div key={index} className="border-l-4 border-yellow-500 pl-4 py-2">
                        <div className="flex items-start">
                          <FiAlertCircle className="h-5 w-5 text-yellow-500 mr-2 mt-0.5 flex-shrink-0" />
                          <div className="flex-1">
                            <p className="text-sm text-gray-700 font-medium">{flaw.flaw}</p>
                            {expandedFlaws && (
                              <div className="mt-2 bg-green-50 border border-green-200 rounded p-3">
                                <p className="text-xs font-semibold text-green-800 mb-1">Revised Example:</p>
                                <p className="text-sm text-green-700">{flaw.revised_example}</p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Job Matches List */}
            {loading && !analysisResults && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Matching Opportunities</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <Skeleton className="h-32 w-full" />
                    <Skeleton className="h-32 w-full" />
                  </div>
                </CardContent>
              </Card>
            )}

            {analysisResults && analysisResults.job_matches.length === 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Matching Opportunities</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-center py-12">
                    <FiSearch className="mx-auto h-12 w-12 text-gray-400" />
                    <p className="mt-4 text-gray-600">No jobs found. Adjust your preferences and try again.</p>
                  </div>
                </CardContent>
              </Card>
            )}

            {analysisResults && analysisResults.job_matches.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Matching Opportunities ({analysisResults.job_matches.length})</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {analysisResults.job_matches.map((job, index) => (
                      <Card key={index} className="border border-gray-200">
                        <CardContent className="p-4">
                          <div className="flex items-start justify-between">
                            <div className="flex-1">
                              <h3 className="font-semibold text-gray-900">{job.role}</h3>
                              <p className="text-sm text-gray-600 mt-1">{job.company}</p>
                              <div className="flex flex-wrap gap-2 mt-3">
                                <Badge variant="outline" className="text-xs">
                                  {job.location}
                                </Badge>
                                <Badge variant="outline" className="text-xs text-green-700 border-green-300">
                                  {job.stipend}
                                </Badge>
                              </div>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleJobExpansion(index)}
                            >
                              {expandedJobs.has(index) ? <FiChevronUp /> : <FiChevronDown />}
                            </Button>
                          </div>

                          {expandedJobs.has(index) && (
                            <div className="mt-4 pt-4 border-t border-gray-200 space-y-2">
                              <div className="flex justify-between text-sm">
                                <span className="text-gray-600">Hiring Manager:</span>
                                <span className="font-medium">{job.hiring_manager}</span>
                              </div>
                              <div className="flex justify-between text-sm">
                                <span className="text-gray-600">Posted:</span>
                                <span className="font-medium">{job.posting_date}</span>
                              </div>
                              {job.job_url && job.job_url !== 'Not available' && (
                                <a
                                  href={job.job_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center text-sm text-blue-600 hover:text-blue-800 mt-2"
                                >
                                  View Job Posting
                                  <FiExternalLink className="ml-1 h-3 w-3" />
                                </a>
                              )}
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          {/* Right Panel - Email Drafts */}
          <div className="lg:col-span-3">
            <Card className="sticky top-24">
              <CardHeader>
                <CardTitle className="text-lg">Cold Outreach Emails</CardTitle>
              </CardHeader>
              <CardContent>
                {!analysisResults || analysisResults.email_drafts.length === 0 ? (
                  <div className="text-center py-8">
                    <FiMail className="mx-auto h-10 w-10 text-gray-400" />
                    <p className="mt-3 text-sm text-gray-600">
                      Email drafts will appear here after job discovery
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Email Drafts */}
                    <div className="space-y-3 max-h-96 overflow-y-auto">
                      {analysisResults.email_drafts.map((email, index) => (
                        <Card key={index} className="border border-gray-200">
                          <CardContent className="p-3">
                            <div className="flex items-start space-x-2">
                              <Checkbox
                                checked={selectedEmails.has(index)}
                                onCheckedChange={() => toggleEmailSelection(index)}
                                className="mt-1"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between mb-1">
                                  <p className="text-sm font-semibold text-gray-900 truncate">
                                    {email.company}
                                  </p>
                                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0">
                                    <FiEdit className="h-3 w-3" />
                                  </Button>
                                </div>
                                <p className="text-xs text-gray-600 truncate">{email.role}</p>
                                {email.recipient_email && email.recipient_email !== 'Not available' && (
                                  <p className="text-xs text-gray-500 mt-1 truncate">
                                    To: {email.recipient_email}
                                  </p>
                                )}
                                <p className="text-xs font-medium text-gray-700 mt-2 truncate">
                                  {email.subject}
                                </p>
                                <p className="text-xs text-gray-600 mt-1 line-clamp-2">
                                  {email.body.substring(0, 100)}...
                                </p>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>

                    {/* Send Button */}
                    <Button
                      onClick={handleSendEmails}
                      disabled={selectedEmails.size === 0 || sendingEmails}
                      variant="outline"
                      className="w-full border-blue-600 text-blue-600 hover:bg-blue-50"
                    >
                      {sendingEmails ? (
                        <>
                          <FiLoader className="mr-2 h-4 w-4 animate-spin" />
                          Sending...
                        </>
                      ) : (
                        <>
                          <FiCheck className="mr-2 h-4 w-4" />
                          Send Approved Emails ({selectedEmails.size})
                        </>
                      )}
                    </Button>

                    {/* Confirmation Message */}
                    {emailSentMessage && (
                      <div className="bg-green-50 border border-green-200 rounded-lg p-3">
                        <p className="text-sm text-green-800 flex items-center">
                          <FiCheck className="mr-2 h-4 w-4" />
                          {emailSentMessage}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  )
}
