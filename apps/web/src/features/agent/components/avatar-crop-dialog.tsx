import { Button, Label, Modal, Slider, Spinner } from '@heroui/react';
import { ImagePlus } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';

import { avatarImageTypes, cropFrame, panFrame, readAvatar } from './avatar-crop';

export function AvatarUpload({
  disabled,
  onCrop,
}: {
  disabled: boolean;
  onCrop: (photo: Blob) => void;
}) {
  const [file, setFile] = useState<File>();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        hidden
        ref={input}
        type="file"
        aria-label="上传头像"
        accept={avatarImageTypes.join(',')}
        disabled={disabled}
        onChange={(event) => {
          setFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        isDisabled={disabled}
        onPress={() => input.current?.click()}
      >
        <ImagePlus aria-hidden />
        上传头像
      </Button>
      {file && (
        <AvatarCropDialog
          file={file}
          close={() => setFile(undefined)}
          confirm={(photo) => {
            onCrop(photo);
            setFile(undefined);
          }}
        />
      )}
    </>
  );
}

type CropProps = {
  file: File;
  close: () => void;
  confirm: (photo: Blob) => void;
};

function AvatarCropDialog({ file, close, confirm }: CropProps) {
  const [image, setImage] = useState<ImageBitmap>();
  const [error, setError] = useState<string>();
  const [exportError, setExportError] = useState<string>();
  const [pending, setPending] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    let bitmap: ImageBitmap | undefined;
    void readAvatar(file).then(
      (result) => {
        if (!active) return result.close();
        bitmap = result;
        setImage(result);
      },
      (reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : '无法读取图片。');
      },
    );
    return () => {
      active = false;
      bitmap?.close();
    };
  }, [file]);

  function exportPhoto() {
    if (!canvas.current || pending || error) return;
    setPending(true);
    canvas.current.toBlob((blob) => {
      if (blob && blob.size > 0 && blob.size <= 2 * 1024 * 1024) confirm(blob);
      else {
        setExportError('图片处理失败，请重试或更换图片。');
        setPending(false);
      }
    }, 'image/png');
  }
  return (
    <Modal.Backdrop
      isOpen
      isDismissable={!pending}
      isKeyboardDismissDisabled={pending}
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <Modal.Container size="sm" scroll="inside">
        <Modal.Dialog>
          <Modal.Header>
            <Modal.Heading>裁剪头像</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            {image ? (
              <CropCanvas image={image} canvas={canvas} pending={pending} onError={setError} />
            ) : (
              !error && <Spinner aria-label="正在读取图片" />
            )}
            <ErrorNotice message={error ?? exportError} />
          </Modal.Body>
          <Modal.Footer>
            <Button variant="tertiary" slot="close" isDisabled={pending}>
              取消
            </Button>
            <Button
              type="button"
              onPress={exportPhoto}
              isDisabled={!image || !!error}
              isPending={pending}
            >
              {pending && <Spinner size="sm" color="current" aria-hidden />}
              确认裁剪
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

function CropCanvas({
  image,
  canvas,
  pending,
  onError,
}: {
  image: ImageBitmap;
  canvas: React.RefObject<HTMLCanvasElement | null>;
  pending: boolean;
  onError: (message: string) => void;
}) {
  const hint = useId();
  const [frame, setFrame] = useState(() => cropFrame(image, 100));
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return onError('此浏览器无法裁剪图片。');
    const { x, y, side } = frame;
    // 预览和导出共用画布，圆形预览以外的四角也不传给服务端。
    const size = context.canvas.width;
    context.clearRect(0, 0, size, size);
    context.save();
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    context.clip();
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, x, y, side, side, 0, 0, size, size);
    context.restore();
  }, [image, canvas, frame, onError]);

  function move(dx: number, dy: number) {
    setFrame((current) => panFrame(image, current, dx, dy));
  }

  return (
    <div className="grid gap-5 py-2">
      <canvas
        ref={canvas}
        width={512}
        height={512}
        tabIndex={0}
        aria-label="移动头像"
        aria-describedby={hint}
        className="bg-default outline-focus mx-auto aspect-square h-auto w-full max-w-[min(16rem,42dvh)] cursor-grab touch-none rounded-full select-none focus-visible:outline-2 focus-visible:outline-offset-2 active:cursor-grabbing"
        onPointerDown={(event) => {
          if (pending || !event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={(event) => {
          const point = drag.current;
          if (pending || !point || point.id !== event.pointerId) return;
          const size = event.currentTarget.getBoundingClientRect().width;
          if (size > 0) move((event.clientX - point.x) / size, (event.clientY - point.y) / size);
          point.x = event.clientX;
          point.y = event.clientY;
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onKeyDown={(event) => {
          if (pending) return;
          const step = event.shiftKey ? 0.1 : 0.01;
          switch (event.key) {
            case 'ArrowLeft':
              move(-step, 0);
              break;
            case 'ArrowRight':
              move(step, 0);
              break;
            case 'ArrowUp':
              move(0, -step);
              break;
            case 'ArrowDown':
              move(0, step);
              break;
            default:
              return;
          }
          event.preventDefault();
        }}
      />
      <span className="sr-only" id={hint}>
        拖动或按方向键移动，按住 Shift 加速。
      </span>
      <Slider
        minValue={100}
        maxValue={400}
        value={Math.round((100 * Math.min(image.width, image.height)) / frame.side)}
        isDisabled={pending}
        onChange={(zoom) => {
          if (typeof zoom === 'number') setFrame((current) => cropFrame(image, zoom, current));
        }}
      >
        <Label>缩放</Label>
        <Slider.Output>{({ state }) => `${state.getThumbValueLabel(0)}%`}</Slider.Output>
        <Slider.Track>
          <Slider.Fill />
          <Slider.Thumb />
        </Slider.Track>
      </Slider>
    </div>
  );
}
