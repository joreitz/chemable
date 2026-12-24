Attribute VB_Name = "ChemableMain"
' Chemable for Word: double-click a structure from Chemable to edit it there.
' Every Ctrl+S in Chemable replaces the picture here (same place, same scaling).
' Talks to Chemable on this computer only (127.0.0.1), with the token from
' %APPDATA%\chemable\office-bridge.json.
Option Explicit

Private Events As ChemableEvents
Private Port As Long
Private Token As String
Private Polling As Boolean

' open editing sessions
Private SesCount As Long
Private SesId() As String
Private SesKey() As String
Private SesSeq() As Long
Private SesNat() As Double
Private SesFail() As Long

Public Sub AutoExec()
    Set Events = New ChemableEvents
    Set Events.App = Application
End Sub

' Double-click on a picture (from ChemableEvents). True = handled, no Word default action.
Public Function EditSelection(ByVal Sel As Selection) As Boolean
    On Error GoTo Fail
    Dim ils As InlineShape, shp As Shape, doc As Document
    Dim xml As String, shapeName As String, title As String, key As String, saved As String, r As String
    If Sel.Type = 7 Then
        ' wdSelectionInlineShape, wdInlineShapePicture
        If Sel.InlineShapes.Count <> 1 Then Exit Function
        Set ils = Sel.InlineShapes(1)
        If ils.Type <> 3 Then Exit Function
        title = ils.Title
    ElseIf Sel.Type = 8 Then
        ' wdSelectionShape, msoPicture
        If Sel.ShapeRange.Count <> 1 Then Exit Function
        Set shp = Sel.ShapeRange(1)
        If shp.Type <> 13 Then Exit Function
        title = shp.Title
        shapeName = shp.Name
    Else
        Exit Function
    End If
    Set doc = Sel.Document
    If Left$(title, 9) = "Chemable:" Then
        key = Mid$(title, 10)
        saved = SavedData(doc, key)
    End If

    If Not Reachable() Then
        ' known structure: start Chemable and wait for it; any other picture: Word as usual
        If key = "" Then Exit Function
        EditSelection = True
        If Not StartChemable() Then
            MsgBox "Start Chemable, then double-click the structure again.", vbInformation, "Chemable"
            Exit Function
        End If
    End If

    If ils Is Nothing Then
        xml = shp.Anchor.Paragraphs(1).Range.WordOpenXML
    Else
        xml = ils.Range.WordOpenXML
    End If
    r = Http("POST", "/word/edit", saved & vbLf & shapeName & vbLf & xml)
    If Field(r, "id") = "" Then Exit Function
    If key = "" Then
        key = NewKey()
        If ils Is Nothing Then shp.Title = "Chemable:" & key Else ils.Title = "Chemable:" & key
    End If
    AddSession Field(r, "id"), key, Application.MillimetersToPoints(Val(Field(r, "widthMm")))
    EditSelection = True
    Exit Function
Fail:
End Function

' --- Sessions: Word asks every second whether Chemable has something new ---
Private Sub AddSession(ByVal id As String, ByVal key As String, ByVal naturalPt As Double)
    ReDim Preserve SesId(SesCount): ReDim Preserve SesKey(SesCount): ReDim Preserve SesSeq(SesCount)
    ReDim Preserve SesNat(SesCount): ReDim Preserve SesFail(SesCount)
    SesId(SesCount) = id: SesKey(SesCount) = key: SesSeq(SesCount) = 0
    SesNat(SesCount) = naturalPt: SesFail(SesCount) = 0
    SesCount = SesCount + 1
    Schedule
End Sub

Private Sub RemoveSession(ByVal i As Long)
    Dim last As Long
    last = SesCount - 1
    SesId(i) = SesId(last): SesKey(i) = SesKey(last): SesSeq(i) = SesSeq(last)
    SesNat(i) = SesNat(last): SesFail(i) = SesFail(last)
    SesCount = last
End Sub

Private Sub Schedule()
    If Polling Or SesCount = 0 Then Exit Sub
    On Error GoTo Fail
    Application.OnTime When:=Now + TimeSerial(0, 0, 1), Name:="Chemable.ChemableMain.ChemablePoll"
    Polling = True
    Exit Sub
Fail:
    Polling = False
End Sub

Public Sub ChemablePoll()
    Dim i As Long, r As String, png As String, gone As Boolean
    Polling = False
    On Error Resume Next
    For i = SesCount - 1 To 0 Step -1
        gone = False
        r = Http("GET", "/word/updates?id=" & SesId(i) & "&after=" & SesSeq(i), "")
        If Left$(r, 6) = "error=" Then
            SesFail(i) = SesFail(i) + 1
            gone = SesFail(i) > 30
        Else
            SesFail(i) = 0
            png = Field(r, "png")
            If png <> "" Then
                If Not ReplacePicture(i, png, Val(Field(r, "widthMm")), Field(r, "data")) Then
                    ' picture deleted in Word: stop
                    Http "POST", "/word/close?id=" & SesId(i), ""
                    gone = True
                End If
            End If
            SesSeq(i) = Val(Field(r, "seq"))
            If Field(r, "closed") = "1" Then gone = True
        End If
        If gone Then RemoveSession i
    Next
    Schedule
End Sub

' New picture in place of the old one; keeps the scale the user gave it
Private Function ReplacePicture(ByVal i As Long, ByVal png As String, ByVal widthMm As Double, ByVal data As String) As Boolean
    Dim d As Document, ils As InlineShape, shp As Shape, n As InlineShape, s As Shape
    Dim tag As String, w As Double, k As Double
    On Error GoTo Fail
    tag = "Chemable:" & SesKey(i)
    w = Application.MillimetersToPoints(widthMm)
    For Each d In Documents
        For Each ils In d.InlineShapes
            If ils.Title = tag Then
                k = 1
                If SesNat(i) > 0 Then k = ils.Width / SesNat(i)
                Set n = d.InlineShapes.AddPicture(FileName:=png, LinkToFile:=False, SaveWithDocument:=True, Range:=ils.Range)
                n.LockAspectRatio = -1
                n.Width = w * k
                n.Title = tag
                n.AlternativeText = "Chemical structure (Chemable)"
                SaveData d, SesKey(i), data
                SesNat(i) = w
                ReplacePicture = True
                Exit Function
            End If
        Next
        For Each shp In d.Shapes
            If shp.Title = tag Then
                k = 1
                If SesNat(i) > 0 Then k = shp.Width / SesNat(i)
                Set s = d.Shapes.AddPicture(FileName:=png, LinkToFile:=False, SaveWithDocument:=True, Anchor:=shp.Anchor)
                s.LockAspectRatio = -1
                s.Width = w * k
                s.WrapFormat.Type = shp.WrapFormat.Type
                s.RelativeHorizontalPosition = shp.RelativeHorizontalPosition
                s.RelativeVerticalPosition = shp.RelativeVerticalPosition
                s.Left = shp.Left
                s.Top = shp.Top
                s.Title = tag
                s.AlternativeText = "Chemical structure (Chemable)"
                shp.Delete
                SaveData d, SesKey(i), data
                SesNat(i) = w
                ReplacePicture = True
                Exit Function
            End If
        Next
    Next
    Exit Function
Fail:
    ' try again with the next update; only a missing picture ends the session
    ReplacePicture = True
End Function

' Structure data in the document too, in case Word compresses the picture when saving
Private Sub SaveData(ByVal d As Document, ByVal key As String, ByVal data As String)
    If data = "" Then Exit Sub
    On Error Resume Next
    d.Variables("Chemable_" & key).Value = data
    If Err.Number <> 0 Then
        Err.Clear
        d.Variables.Add Name:="Chemable_" & key, Value:=data
    End If
End Sub

Private Function SavedData(ByVal d As Document, ByVal key As String) As String
    On Error Resume Next
    SavedData = d.Variables("Chemable_" & key).Value
End Function

Private Function NewKey() As String
    Randomize
    NewKey = LCase$(Hex$(CLng(Timer * 100)) & Hex$(Int(Rnd * 65536)) & Hex$(Int(Rnd * 65536)))
End Function

' --- Connection to Chemable ---
Private Function LoadConfig() As Boolean
    On Error GoTo Fail
    Dim p As String, f As Integer, s As String
    p = Environ$("APPDATA") & "\chemable\office-bridge.json"
    If Len(Dir$(p)) = 0 Then Exit Function
    f = FreeFile
    Open p For Binary Access Read As #f
    s = Space$(LOF(f))
    Get #f, , s
    Close #f
    Token = JsonValue(s, "token")
    Port = Val(JsonValue(s, "port"))
    LoadConfig = (Token <> "" And Port > 0)
    Exit Function
Fail:
    LoadConfig = False
End Function

Private Function Reachable() As Boolean
    If Not LoadConfig() Then Exit Function
    Reachable = (Left$(Http("GET", "/ping", ""), 6) <> "error=")
End Function

' Chemable writes its start command to %APPDATA%\chemable\launch.txt
Private Function StartChemable() As Boolean
    On Error GoTo Fail
    Dim p As String, f As Integer, cmd As String, t As Single, t2 As Single
    p = Environ$("APPDATA") & "\chemable\launch.txt"
    If Len(Dir$(p)) = 0 Then Exit Function
    f = FreeFile
    Open p For Input As #f
    Line Input #f, cmd
    Close #f
    Shell cmd, vbNormalFocus
    t = Timer
    Do While Timer - t < 25
        t2 = Timer
        Do While Timer - t2 < 0.5
            DoEvents
        Loop
        If Reachable() Then
            StartChemable = True
            Exit Function
        End If
    Loop
    Exit Function
Fail:
    StartChemable = False
End Function

Private Function Http(ByVal method As String, ByVal path As String, ByVal body As String) As String
    On Error GoTo Fail
    Dim x As Object
    Set x = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    x.setTimeouts 1000, 1000, 5000, 15000
    x.Open method, "http://127.0.0.1:" & Port & path, False
    x.setRequestHeader "X-Chemable-Token", Token
    x.setRequestHeader "Content-Type", "text/plain; charset=utf-8"
    x.send body
    If x.Status = 200 Then
        Http = x.responseText
    Else
        Http = "error=" & x.Status
    End If
    Exit Function
Fail:
    Http = "error=" & Err.Description
End Function

' "key=value" lines
Private Function Field(ByVal r As String, ByVal fieldName As String) As String
    Dim lines() As String, i As Long
    lines = Split(r, vbLf)
    For i = 0 To UBound(lines)
        If Left$(lines(i), Len(fieldName) + 1) = fieldName & "=" Then
            Field = Mid$(lines(i), Len(fieldName) + 2)
            Exit Function
        End If
    Next
End Function

' string or number value from a flat JSON object
Private Function JsonValue(ByVal s As String, ByVal key As String) As String
    Dim i As Long, j As Long, c As String
    i = InStr(s, """" & key & """")
    If i = 0 Then Exit Function
    i = InStr(i + Len(key) + 2, s, ":")
    If i = 0 Then Exit Function
    i = i + 1
    Do While i <= Len(s)
        c = Mid$(s, i, 1)
        If c <> " " And c <> vbTab And c <> vbCr And c <> vbLf Then Exit Do
        i = i + 1
    Loop
    If Mid$(s, i, 1) = """" Then
        j = InStr(i + 1, s, """")
        If j > i Then JsonValue = Mid$(s, i + 1, j - i - 1)
    Else
        j = i
        Do While j <= Len(s)
            If InStr("0123456789", Mid$(s, j, 1)) = 0 Then Exit Do
            j = j + 1
        Loop
        JsonValue = Mid$(s, i, j - i)
    End If
End Function

' --- Experimental: compound numbers as fields ---
' A content control tagged "ChemableCmp:<key>" holds the number. The key comes from the structure
' (canonical SMILES), so renaming the compound in Chemable and Update numbers changes the text here.
Public Sub RibbonInsertNumber(control As Object)
    InsertCompoundNumber
End Sub

Public Sub RibbonUpdateNumbers(control As Object)
    UpdateCompoundNumbers
End Sub

Private Function CompoundList() As String
    If Not Reachable() Then
        MsgBox "Start Chemable and open the project folder first.", vbInformation, "Chemable"
        Exit Function
    End If
    CompoundList = Http("GET", "/word/compounds", "")
    If Left$(CompoundList, 6) = "error=" Then
        MsgBox "Chemable did not answer (" & Mid$(CompoundList, 7) & ").", vbExclamation, "Chemable"
        CompoundList = ""
    End If
End Function

' Lines "key<TAB>name<TAB>formula"; returns the key for a name (case-insensitive) or ""
Private Function KeyForName(ByVal list As String, ByVal nm As String) As String
    Dim lines() As String, parts() As String, i As Long
    lines = Split(list, vbLf)
    For i = 0 To UBound(lines)
        parts = Split(lines(i), vbTab)
        If UBound(parts) >= 1 Then
            If LCase$(Trim$(parts(1))) = LCase$(Trim$(nm)) Then KeyForName = parts(0): Exit Function
        End If
    Next
End Function

Private Function NameForKey(ByVal list As String, ByVal key As String) As String
    Dim lines() As String, parts() As String, i As Long
    lines = Split(list, vbLf)
    For i = 0 To UBound(lines)
        parts = Split(lines(i), vbTab)
        If UBound(parts) >= 1 Then
            If parts(0) = key Then NameForKey = parts(1): Exit Function
        End If
    Next
End Function

Public Sub InsertCompoundNumber()
    On Error GoTo Fail
    Dim list As String, nm As String, key As String, prompt As String
    Dim lines() As String, parts() As String, i As Long, n As Long
    Dim r As Range, cc As ContentControl
    list = CompoundList()
    If list = "" Then Exit Sub
    ' selected text that is a compound name: link it directly
    nm = Trim$(Selection.Range.Text)
    If Len(nm) > 0 And Len(nm) < 60 Then key = KeyForName(list, nm)
    If key = "" Then
        lines = Split(list, vbLf)
        prompt = "Compound (name or number):" & vbLf
        For i = 0 To UBound(lines)
            parts = Split(lines(i), vbTab)
            If UBound(parts) >= 2 Then
                If n < 14 Then prompt = prompt & vbLf & parts(1) & "   " & parts(2)
                n = n + 1
            End If
        Next
        If n = 0 Then MsgBox "No named structures in the open Chemable project.", vbInformation, "Chemable": Exit Sub
        If n > 14 Then prompt = prompt & vbLf & "..."
        nm = Trim$(InputBox(prompt, "Insert compound number"))
        If nm = "" Then Exit Sub
        key = KeyForName(list, nm)
        If key = "" Then MsgBox "No compound named """ & nm & """ in Chemable.", vbExclamation, "Chemable": Exit Sub
    End If
    nm = NameForKey(list, key)
    Set r = Selection.Range
    r.Text = nm
    Set cc = ActiveDocument.ContentControls.Add(1, r)
    ' 1 = wdContentControlText
    cc.Tag = "ChemableCmp:" & key
    cc.Title = "Compound " & nm
    cc.Range.Font.Bold = True
    Selection.SetRange cc.Range.End + 1, cc.Range.End + 1
    Exit Sub
Fail:
    MsgBox "Could not insert the number: " & Err.Description, vbExclamation, "Chemable"
End Sub

Public Sub UpdateCompoundNumbers()
    On Error GoTo Fail
    Dim list As String, cc As ContentControl, key As String, nm As String, changed As Long, missing As Long
    list = CompoundList()
    If list = "" Then Exit Sub
    For Each cc In ActiveDocument.ContentControls
        If Left$(cc.Tag, 12) = "ChemableCmp:" Then
            key = Mid$(cc.Tag, 13)
            nm = NameForKey(list, key)
            If nm = "" Then
                missing = missing + 1
            ElseIf cc.Range.Text <> nm Then
                cc.Range.Text = nm
                cc.Title = "Compound " & nm
                changed = changed + 1
            End If
        End If
    Next
    If missing > 0 Then
        MsgBox changed & " numbers updated. " & missing & " not found in the open project (structure changed or other project).", vbInformation, "Chemable"
    Else
        Application.StatusBar = "Chemable: " & changed & " compound numbers updated"
    End If
    Exit Sub
Fail:
    MsgBox "Could not update the numbers: " & Err.Description, vbExclamation, "Chemable"
End Sub
