'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { embedUpload } from '@/lib/embedding'
import { AppHeader } from './_components/AppHeader'
import { buttonPrimary, Eyebrow, inputClass, LoadingPage, Page, Spinner } from './_components/ui'

const supabaseAuth = createClient()

const MAX_BYTES = 10 * 1024 * 1024

type Step = 'idle' | 'uploading' | 'analyzing'
const STEP_LABEL: Record<Step, string> = {
    idle: 'Start searching',
    uploading: 'Uploading photo…',
    analyzing: 'Analyzing photo…',
}

export default function Home() {
    const [file, setFile] = useState<File | null>(null)
    const [description, setDescription] = useState('')
    const [step, setStep] = useState<Step>('idle')
    const [error, setError] = useState('')
    const [dragging, setDragging] = useState(false)
    const [userEmail, setUserEmail] = useState<string | null>(null)

    const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
    useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

    useEffect(() => {
        async function checkAuth() {
            const { data: { user } } = await supabaseAuth.auth.getUser()
            if (!user) {
                window.location.href = '/login'
                return
            }
            setUserEmail(user.email ?? null)
        }
        checkAuth()
    }, [])

    const chooseFile = (f: File | null | undefined) => {
        setError('')
        if (!f) return
        if (!f.type.startsWith('image/')) return setError('Please choose an image file.')
        if (f.size > MAX_BYTES) return setError('That image is over 10 MB. Please choose a smaller one.')
        setFile(f)
    }

    const handleSubmit = async (e: { preventDefault(): void }) => {
        e.preventDefault()
        if (!file) return setError('Add a photo of the item first.')
        setError('')
        setStep('uploading')

        const fail = (message: string) => {
            setError(message)
            setStep('idle')
        }

        const { data: { user } } = await supabaseAuth.auth.getUser()
        if (!user) {
            window.location.href = '/login'
            return
        }

        const fileExt = file.name.split('.').pop()
        const fileName = `${Date.now()}.${fileExt}`
        const { error: uploadError } = await supabaseAuth.storage.from('uploads').upload(fileName, file)
        if (uploadError) return fail('Upload failed: ' + uploadError.message)

        const { data: urlData } = supabaseAuth.storage.from('uploads').getPublicUrl(fileName)

        const { data: insertData, error: insertError } = await supabaseAuth
            .from('uploads')
            .insert({ email: user.email, description, image_url: urlData.publicUrl, user_id: user.id })
            .select('id')
            .single()
        if (insertError || !insertData) return fail('Saving failed: ' + insertError?.message)
        const uploadId = insertData.id

        setStep('analyzing')
        let embeddings: Awaited<ReturnType<typeof embedUpload>>
        try {
            embeddings = await embedUpload(urlData.publicUrl)
        } catch (err) {
            console.error('Embedding failed:', err)
            // Don't leave a row behind that can never be searched.
            await supabaseAuth.from('uploads').delete().eq('id', uploadId)
            return fail("We couldn't process that image. Please try again in a minute.")
        }

        let { error: embedError } = await supabaseAuth
            .from('uploads')
            .update(embeddings.dinov2
                ? { embedding: embeddings.clip, dino_embedding: embeddings.dinov2 }
                : { embedding: embeddings.clip })
            .eq('id', uploadId)
        if (embedError && embeddings.dinov2) {
            // The dino_embedding column may not exist yet. CLIP alone still works.
            console.warn('Saving the DINOv2 embedding failed, saving CLIP only:', embedError.message)
            ;({ error: embedError } = await supabaseAuth.from('uploads').update({ embedding: embeddings.clip }).eq('id', uploadId))
        }
        if (embedError) return fail('Saving failed: ' + embedError.message)

        window.location.href = `/uploads/${uploadId}?new=1`
    }

    if (!userEmail) return <LoadingPage />

    const busy = step !== 'idle'

    return (
        <>
            <AppHeader showNewSearch={false} />
            <Page width="max-w-2xl">
                <Eyebrow>New search</Eyebrow>
                <h1 className="mt-3 font-serif text-4xl font-medium leading-[1.1] tracking-[-0.02em] sm:text-[52px]">
                    What are you <em>looking for?</em>
                </h1>
                <p className="mt-4 text-[17px] text-muted">
                    Upload a photo of the item. Fetch looks for listings that match it every day and emails you the moment one turns up.
                </p>

                <form onSubmit={handleSubmit} className="mt-10 space-y-6">
                    <label
                        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
                        onDragLeave={() => setDragging(false)}
                        onDrop={(e) => { e.preventDefault(); setDragging(false); chooseFile(e.dataTransfer.files?.[0]) }}
                        className={`relative flex aspect-[4/3] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border transition ${
                            dragging ? 'border-coral bg-coral-soft' : 'border-dashed border-ink/20 bg-white hover:border-ink/40'
                        } ${busy ? 'pointer-events-none' : ''}`}
                    >
                        <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            disabled={busy}
                            onChange={(e) => chooseFile(e.target.files?.[0])}
                        />
                        {previewUrl ? (
                            <>
                                <img src={previewUrl} alt="Your photo" className="absolute inset-0 size-full bg-[#ece8e1] object-contain" />
                                {!busy && (
                                    <span className="absolute bottom-4 rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink shadow-sm">
                                        Change photo
                                    </span>
                                )}
                            </>
                        ) : (
                            <div className="px-6 text-center">
                                <div className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-paper text-muted">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="size-6" aria-hidden>
                                        <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
                                        <circle cx="9" cy="10" r="1.6" />
                                        <path d="M20.5 15.5l-4.6-4.6a1.5 1.5 0 00-2.1 0L5 19.5" strokeLinecap="round" />
                                    </svg>
                                </div>
                                <p className="text-[15px] font-medium text-ink">Drop a photo here, or click to choose</p>
                                <p className="mt-1 text-sm text-muted">A clear photo of just the item works best</p>
                            </div>
                        )}
                    </label>

                    <div>
                        <label htmlFor="description" className="block text-[15px] font-medium">
                            Description <span className="font-normal text-muted">(optional)</span>
                        </label>
                        <textarea
                            id="description"
                            placeholder="e.g. pink stuffed pig with a bow, about 10 inches"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            disabled={busy}
                            rows={3}
                            className={`${inputClass} mt-2 resize-none`}
                        />
                    </div>

                    {error && (
                        <p role="alert" className="rounded-2xl border border-coral/30 bg-coral-soft px-5 py-4 text-[15px] text-coral-dark">{error}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-4">
                        <button type="submit" disabled={busy} className={`${buttonPrimary} px-6 py-3`}>
                            {busy && <Spinner />}
                            {STEP_LABEL[step]}
                        </button>
                        {step === 'analyzing' && (
                            <p className="text-sm text-muted">This can take up to 30 seconds the first time.</p>
                        )}
                    </div>
                </form>
            </Page>
        </>
    )
}
