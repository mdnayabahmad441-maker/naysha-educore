"use client"

import { useEffect, useState } from "react"
import { supabase } from "@/lib/supabase"
import { dbGet } from "@/lib/db"
import { getSchoolId } from "@/lib/school"
import { getActiveAcademicYear } from "@/lib/academic"
import { getSettings } from "@/lib/settings"
import { normalizeDocumentLayout } from "@/lib/document-layouts"
import ReportCard from "@/components/exams/ReportCard"
import { apiFetch } from "@/lib/api-client"

import jsPDF from "jspdf"
import html2canvas from "html2canvas"
import JSZip from "jszip"
import { saveAs } from "file-saver"

const unsupportedCanvasColor = /(oklab|oklch|color-mix|lab\(|lch\()/i

function safeCssValue(value: string, fallback: string) {
  return unsupportedCanvasColor.test(value) ? fallback : value
}

function prepareForHtml2Canvas(root: HTMLElement) {
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))]

  elements.forEach((element) => {
    const style = window.getComputedStyle(element)

    element.style.color = safeCssValue(style.color, "#111827")
    element.style.backgroundColor = safeCssValue(style.backgroundColor, "transparent")
    element.style.borderTopColor = safeCssValue(style.borderTopColor, "rgba(148, 163, 184, 0.55)")
    element.style.borderRightColor = safeCssValue(style.borderRightColor, "rgba(148, 163, 184, 0.55)")
    element.style.borderBottomColor = safeCssValue(style.borderBottomColor, "rgba(148, 163, 184, 0.55)")
    element.style.borderLeftColor = safeCssValue(style.borderLeftColor, "rgba(148, 163, 184, 0.55)")
    element.style.outlineColor = safeCssValue(style.outlineColor, "transparent")
    element.style.textDecorationColor = safeCssValue(style.textDecorationColor, "currentColor")

    if (unsupportedCanvasColor.test(style.boxShadow)) {
      element.style.boxShadow = "none"
    }

    if (unsupportedCanvasColor.test(style.backgroundImage)) {
      element.style.backgroundImage = "none"
    }
  })
}

export default function ReportCardPage(){

  const [classes,setClasses] = useState<any[]>([])
  const [subjects,setSubjects] = useState<any[]>([])
  const [exams,setExams] = useState<any[]>([])
  const [school,setSchool] = useState<any>(null)
  const [reportCardTemplateUrl, setReportCardTemplateUrl] = useState("")
  const [reportCardLayout, setReportCardLayout] = useState(() => normalizeDocumentLayout("report_card", null))

  const [selectedClass,setSelectedClass] = useState("")
  const [selectedExam,setSelectedExam] = useState("")
  const [reports,setReports] = useState<any[]>([])

  const [loading,setLoading] = useState(false)
  const [downloading,setDownloading] = useState(false)
  const [sending,setSending] = useState(false)
  const [generatingRemarks,setGeneratingRemarks] = useState(false)

  const saveOrUpdateResult = async (row:any) => {
    const { data: existing, error: lookupError } = await supabase
      .from("results")
      .select("id")
      .eq("student_id", row.student_id)
      .eq("exam_id", row.exam_id)
      .eq("school_id", row.school_id)
      .maybeSingle()

    if (lookupError) return lookupError

    if (existing?.id) {
      const { error } = await supabase
        .from("results")
        .update({
          class_id: row.class_id,
          total_marks: row.total_marks,
          obtained_marks: row.obtained_marks,
          percentage: row.percentage,
          result: row.result,
          grade: row.grade
        })
        .eq("id", existing.id)

      return error
    }

    const { error } = await supabase
      .from("results")
      .insert({
        id: crypto.randomUUID(),
        ...row
      })

    return error
  }

  async function init(){
    const schoolId = await getSchoolId()

    const [loadedClasses, loadedSubjects, loadedExams, schoolRes, templateSetting, layoutSetting] = await Promise.all([
      dbGet("classes"),
      dbGet("subjects"),
      dbGet("exams"),
      supabase
        .from("schools")
        .select("*")
        .eq("id", schoolId)
        .single(),
      getSettings("report_card_template"),
      getSettings("report_card_layout")
    ])

    setClasses(loadedClasses)
    setSubjects(loadedSubjects)
    setExams(loadedExams)
    setSchool(schoolRes.data || null)
    setReportCardTemplateUrl(typeof templateSetting === "string" ? templateSetting : "")
    setReportCardLayout(normalizeDocumentLayout("report_card", layoutSetting))
  }

  useEffect(()=>{
    init()
  },[])

  // ==========================
  // GENERATE RESULTS (FIXED)
  // ==========================
  const generateClassResults = async ()=>{

    if(!selectedClass || !selectedExam){
      alert("Select class & exam")
      return
    }

    setLoading(true)

    try{

      const schoolId = await getSchoolId()

      if(!schoolId){
        alert("School not found")
        return
      }

      const year = await getActiveAcademicYear()
      let enrollQuery = supabase
        .from("student_enrollments")
        .select("student_id, roll_number, students:student_id(id, name, student_code, phone)")
        .eq("class_id", selectedClass)
        .eq("school_id", schoolId)
      if(year) enrollQuery = enrollQuery.eq("academic_year_id", year.id)
      const { data: enrollments } = await enrollQuery
      const classStudents = (enrollments || []).map((e: any) => ({
        id: e.student_id,
        name: e.students?.name ?? "Unknown",
        student_code: e.students?.student_code ?? null,
        phone: e.students?.phone ?? null,
        roll_number: e.roll_number
      }))

      // Fetch father_name from parents table
      const studentIds = classStudents.map((s) => s.id)
      const parentMap = new Map<string, string>()
      if (studentIds.length > 0) {
        const { data: parentData } = await supabase
          .from("parents")
          .select("student_id,father_name")
          .in("student_id", studentIds)
        ;(parentData || []).forEach((p: any) => {
          if (p.father_name) parentMap.set(p.student_id, p.father_name)
        })
      }

      const classStudentsWithParents = classStudents.map((s) => ({
        ...s,
        father_name: parentMap.get(s.id) || null
      }))

      const { data: exSubData, error: exErr } = await supabase
        .from("exam_subjects")
        .select("*")
        .eq("exam_id", selectedExam)

      if(exErr){
        console.error(exErr)
        alert("Exam subjects error")
        return
      }

      const { data: marksDataRaw, error: marksErr } = await supabase
        .from("marks")
        .select("*")
        .eq("exam_id", selectedExam)

      if(marksErr){
        console.error(marksErr)
        alert("Marks error")
        return
      }

      const exSub = exSubData || []
      const marksData = marksDataRaw || []

      const reportsTemp:any[] = []

      for(const student of classStudentsWithParents){

        let totalMarks = 0
        let obtainedMarks = 0
        let hasFailedSubject = false

        const rows = exSub.map((s:any)=>{

          const subject = subjects.find(
            (sub)=>sub.id === s.subject_id
          )

          const markObj = marksData.find(
            (m:any)=>
              m.student_id === student.id &&
              m.subject_id === s.subject_id
          )

          const obtained = markObj?.marks_obtained ?? 0
          const total = s.total_marks ?? 100
          const passing = Math.ceil(total * 0.33)

          totalMarks += total
          obtainedMarks += obtained

          const status = obtained >= passing ? "PASS" : "FAIL"
          if(status === "FAIL") hasFailedSubject = true

          return {
            name: subject?.name || "Unknown",
            total,
            passing,
            obtained,
            status
          }
        })

        const percentage =
          totalMarks > 0 ? (obtainedMarks / totalMarks) * 100 : 0

        const finalResult =
          hasFailedSubject || percentage < 33 ? "FAIL" : "PASS"

        let grade = "F"

        if(finalResult === "PASS"){
          if(percentage >= 90) grade = "A+"
          else if(percentage >= 75) grade = "A"
          else if(percentage >= 60) grade = "B"
          else if(percentage >= 50) grade = "C"
          else grade = "D"
        }

        // ✅ FIXED UPSERT (NO MORE 400 ERROR)
        const upsertError = await saveOrUpdateResult({
            student_id: student.id,
            exam_id: selectedExam,
            class_id: selectedClass,
            school_id: schoolId,

            total_marks: totalMarks,
            obtained_marks: obtainedMarks,
            percentage: percentage,

            result: finalResult,
            grade: grade
          })

        if(upsertError){
          console.error("UPSERT ERROR:", upsertError)
          alert("Result save failed — check console")
        }

        reportsTemp.push({
          student,
          report:{
            rows,
            totalMarks,
            obtainedMarks,
            percentage,
            finalResult,
            grade,
            remark: ""
          }
        })
      }

      setReports(reportsTemp)

    }catch(err){
      console.error(err)
      alert("Unexpected error")
    }

    setLoading(false)
  }

  // ==========================
  // PDF
  // ==========================
  const createPDFBlob = async (element:HTMLElement)=>{

    const clone = element.cloneNode(true) as HTMLElement
    const sourceWidth = Math.max(element.getBoundingClientRect().width, element.scrollWidth, 794)

    const captureHost = document.createElement("div")
    captureHost.style.position = "fixed"
    captureHost.style.left = "0"
    captureHost.style.top = "0"
    captureHost.style.width = `${sourceWidth}px`
    captureHost.style.background = "#ffffff"
    captureHost.style.zIndex = "2147483647"
    captureHost.style.pointerEvents = "none"

    clone.style.width = `${sourceWidth}px`
    clone.style.maxWidth = "none"
    clone.style.background = "#ffffff"

    captureHost.appendChild(clone)
    document.body.appendChild(captureHost)
    prepareForHtml2Canvas(clone)

    try {
      const canvas = await html2canvas(clone,{
        scale:2,
        backgroundColor:"#ffffff",
        useCORS:true,
        allowTaint:false,
        logging:false,
        windowWidth:sourceWidth,
        width:sourceWidth,
        height:clone.scrollHeight
      })

      const img = canvas.toDataURL("image/png")
      const orientation = canvas.width > canvas.height ? "landscape" : "portrait"
      const pdf = new jsPDF({
        orientation,
        unit:"mm",
        format:"a4"
      })
      const pageW = pdf.internal.pageSize.getWidth()
      const pageH = pdf.internal.pageSize.getHeight()
      const imgH = (canvas.height * pageW) / canvas.width
      const renderH = Math.min(imgH, pageH)

      pdf.addImage(img,"PNG",0,0,pageW,renderH)

      return pdf.output("blob")
    } finally {
      document.body.removeChild(captureHost)
    }
  }

  // ==========================
  // ZIP DOWNLOAD
  // ==========================
  const downloadAllPDFs = async ()=>{

    if(reports.length === 0){
      alert("Generate first")
      return
    }

    setDownloading(true)

    try {
      const zip = new JSZip()
      const cards = document.querySelectorAll(".report-card")

      for(let i=0;i<cards.length;i++){
        const blob = await createPDFBlob(cards[i] as HTMLElement)
        const studentName = reports[i]?.student?.name
          ? String(reports[i].student.name).replace(/[^a-z0-9]+/gi, "_")
          : `report_${i+1}`
        zip.file(`${studentName}.pdf`, blob)
      }

      const content = await zip.generateAsync({ type:"blob" })
      saveAs(content, "report-cards.zip")
    } catch (error) {
      console.error("Report card download error:", error)
      alert(error instanceof Error ? error.message : "Failed to download report cards")
    } finally {
      setDownloading(false)
    }
  }

  // ==========================
  // WHATSAPP
  // ==========================
  const sendWhatsApp = async ()=>{

    if(reports.length === 0){
      alert("Generate first")
      return
    }

    setSending(true)

    let success = 0
    let failed = 0

    for(const r of reports){

      const student = r.student

      if(!student.phone){
        failed++
        continue
      }

      const phone = student.phone.startsWith("+")
        ? student.phone
        : "+91" + student.phone

      try{
        const res = await apiFetch("/api/send-whatsapp",{
          method:"POST",
          headers:{ "Content-Type":"application/json" },
          body: JSON.stringify({
            phone,
            message: `${school?.name || "School"}: Result for ${r.student.name} — ${r.report.percentage.toFixed(1)}% - Grade ${r.report.grade} (${r.report.finalResult})`,
          })
        })

        const result = await res.json().catch(() => null)
        if(res.ok && result?.success === true) success++
        else failed++

      }catch{
        failed++
      }
    }

    alert(`Done\nSuccess: ${success}\nFailed: ${failed}`)
    setSending(false)
  }

  const generateAiRemarks = async ()=>{
    if(reports.length === 0){
      alert("Generate report cards first")
      return
    }

    setGeneratingRemarks(true)

    try{
      const schoolId = await getSchoolId()
      const examName = exams.find((item)=>item.id === selectedExam)?.name || "Exam"
      const className = classes.find((item)=>item.id === selectedClass)?.name || "Class"

      const nextReports = []

      for (const entry of reports) {
        const strengths = entry.report.rows
          .filter((row:any)=>row.status === "PASS" && row.obtained >= row.total * 0.75)
          .map((row:any)=>row.name)
          .join(", ")

        const concerns = entry.report.rows
          .filter((row:any)=>row.status === "FAIL" || row.obtained < row.total * 0.5)
          .map((row:any)=>row.name)
          .join(", ")

        try{
          const response = await apiFetch("/api/ai/text",{
            method:"POST",
            headers:{ "Content-Type":"application/json" },
            body: JSON.stringify({
              task: "report_card_remark",
              schoolId,
              schoolName: school?.name || "School",
              studentName: entry.student.name,
              className,
              examName,
              percentage: entry.report.percentage.toFixed(2),
              grade: entry.report.grade,
              result: entry.report.finalResult,
              strengths,
              concerns
            })
          })

          const result = await response.json()

          nextReports.push({
            ...entry,
            report: {
              ...entry.report,
              remark: response.ok && result?.data?.remark
                ? result.data.remark
                : entry.report.remark || "Consistent effort shown throughout the term."
            }
          })
        }catch{
          nextReports.push(entry)
        }
      }

      setReports(nextReports)
      alert("AI remarks generated for the selected report cards.")
    }catch(err){
      console.error(err)
      alert("Failed to generate AI remarks")
    }

    setGeneratingRemarks(false)
  }

  const classObj = classes.find(c=>c.id === selectedClass)
  const examObj = exams.find(e=>e.id === selectedExam)

  return(
    <div className="p-6 bg-[#0b1220] min-h-screen text-white">

      <h1 className="text-2xl mb-6">Report Cards</h1>

      <div className="flex gap-4 mb-6 flex-wrap">

        <select onChange={(e)=>setSelectedClass(e.target.value)} className="p-3 bg-[#0f172a] rounded">
          <option value="">Class</option>
          {classes.map(c=>(
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>

        <select onChange={(e)=>setSelectedExam(e.target.value)} className="p-3 bg-[#0f172a] rounded">
          <option value="">Exam</option>
          {exams.map(e=>(
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>

        <button onClick={generateClassResults} className="bg-blue-600 px-4 py-2 rounded">
          {loading ? "Generating..." : "Generate"}
        </button>

        <button onClick={downloadAllPDFs} className="bg-green-600 px-4 py-2 rounded">
          {downloading ? "Downloading..." : "Download ZIP"}
        </button>

        <button onClick={sendWhatsApp} className="bg-purple-600 px-4 py-2 rounded">
          {sending ? "Sending..." : "Send WhatsApp"}
        </button>

        <button onClick={generateAiRemarks} className="bg-amber-600 px-4 py-2 rounded">
          {generatingRemarks ? "Generating Remarks..." : "Generate AI Remarks"}
        </button>

      </div>

      <div className="mb-6 rounded-2xl border border-white/10 bg-white/5 p-4 text-sm text-gray-300">
        {reportCardTemplateUrl
          ? "Uploaded school report card template is active for generation."
          : "No report card template uploaded yet. Upload one from Settings to brand the generated reports."}
      </div>

      <div className="space-y-10">
        {reports.map((r,i)=>(
          <div key={i} className="report-card">
            <ReportCard
              student={r.student}
              report={r.report}
              school={school}
              exam={examObj}
              classData={classObj}
              templateUrl={reportCardTemplateUrl || null}
              layout={reportCardLayout}
            />
          </div>
        ))}
      </div>

    </div>
  )
}
