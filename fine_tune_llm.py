#!/usr/bin/env python3
"""
Fine-tune Qwen LLM for Arabic sales conversations using LoRA
Quick start: python fine_tune_llm.py
"""

import json
import os
from transformers import (
    AutoModelForCausalLM,
    AutoTokenizer,
    TrainingArguments,
    Trainer,
    DataCollatorForLanguageModeling
)
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from datasets import Dataset
import torch

# Configuration
MODEL_NAME = "Qwen/Qwen2.5-0.5B-Instruct"  # Small and fast
OUTPUT_DIR = "./qwen-sales-arabic"
TRAINING_DATA = "training_data.json"  # Your training data file

def load_training_data(data_path):
    """Load training data from JSON file"""
    if not os.path.exists(data_path):
        print(f"❌ Training data file not found: {data_path}")
        print("📝 Creating example training_data.json...")
        
        # Create example file
        example_data = [
            {
                "instruction": "You are a professional Arabic sales agent. Be friendly and helpful.",
                "input": "العميل: مرحبا",
                "output": "مرحبا بكم! كيف يمكنني مساعدتكم اليوم؟"
            }
        ]
        
        with open(data_path, "w", encoding="utf-8") as f:
            json.dump(example_data, f, ensure_ascii=False, indent=2)
        
        print(f"✅ Created {data_path} with example data")
        print("📝 Please edit it with your own training examples and run again")
        return None
    
    with open(data_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    
    print(f"✅ Loaded {len(data)} training examples")
    return data

def format_prompt(instruction, input_text, output):
    """Format data for instruction tuning"""
    if input_text:
        prompt = f"### Instruction:\n{instruction}\n\n### Input:\n{input_text}\n\n### Response:\n{output}"
    else:
        prompt = f"### Instruction:\n{instruction}\n\n### Response:\n{output}"
    return prompt

def main():
    """Main training function"""
    print("🚀 Starting LLM Fine-Tuning for Arabic Sales...")
    print("=" * 60)
    
    # Load training data
    training_data = load_training_data(TRAINING_DATA)
    if not training_data:
        return
    
    print(f"\n📚 Model: {MODEL_NAME}")
    print(f"📁 Output: {OUTPUT_DIR}")
    print(f"📊 Training examples: {len(training_data)}")
    print("=" * 60)
    
    # Check for GPU
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"🖥️  Device: {device}")
    if device == "cpu":
        print("⚠️  Warning: Training on CPU will be very slow. GPU recommended.")
    
    # Load model and tokenizer
    print("\n📥 Loading model and tokenizer...")
    tokenizer = AutoTokenizer.from_pretrained(MODEL_NAME)
    
    # Set pad token if not exists
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    
    model = AutoModelForCausalLM.from_pretrained(
        MODEL_NAME,
        torch_dtype=torch.float16 if device == "cuda" else torch.float32,
        device_map="auto" if device == "cuda" else None,
        load_in_8bit=(device == "cuda"),  # Use 8-bit for GPU memory efficiency
    )
    
    print("✅ Model loaded")
    
    # Configure LoRA
    print("\n🔧 Configuring LoRA...")
    lora_config = LoraConfig(
        r=16,  # Rank - higher = more parameters, better quality (8, 16, 32, 64)
        lora_alpha=32,  # Scaling factor (usually 2x r)
        target_modules=["q_proj", "v_proj", "k_proj", "o_proj"],  # Layers to adapt
        lora_dropout=0.05,  # Dropout for LoRA layers
        bias="none",
        task_type="CAUSAL_LM"
    )
    
    # Prepare model for LoRA
    model = prepare_model_for_kbit_training(model) if device == "cuda" else model
    model = get_peft_model(model, lora_config)
    
    print("✅ LoRA configured")
    
    # Prepare dataset
    print("\n📊 Preparing dataset...")
    
    def tokenize_function(examples):
        """Tokenize the prompts"""
        # Format prompts
        prompts = [
            format_prompt(inst, inp, out)
            for inst, inp, out in zip(
                examples["instruction"],
                examples.get("input", [""] * len(examples["instruction"])),
                examples["output"]
            )
        ]
        
        # Tokenize
        tokenized = tokenizer(
            prompts,
            truncation=True,
            max_length=512,  # Adjust based on your needs
            padding="max_length",
        )
        
        # Labels are the same as input_ids (for causal LM)
        tokenized["labels"] = tokenized["input_ids"].copy()
        
        return tokenized
    
    # Convert to dataset format
    dataset = Dataset.from_list(training_data)
    tokenized_dataset = dataset.map(tokenize_function, batched=True, remove_columns=dataset.column_names)
    
    print(f"✅ Dataset prepared: {len(tokenized_dataset)} examples")
    
    # Training arguments
    print("\n⚙️  Configuring training...")
    training_args = TrainingArguments(
        output_dir=OUTPUT_DIR,
        num_train_epochs=3,  # Number of training epochs
        per_device_train_batch_size=4 if device == "cuda" else 1,  # Batch size
        gradient_accumulation_steps=4,  # Effective batch size
        learning_rate=2e-4,  # Learning rate
        fp16=(device == "cuda"),  # Mixed precision (GPU only)
        logging_steps=10,
        save_steps=100,
        evaluation_strategy="no",
        save_total_limit=3,  # Keep only last 3 checkpoints
        warmup_steps=min(100, len(training_data) // 10),  # 10% of data
        lr_scheduler_type="cosine",
        report_to="none",  # Disable wandb/tensorboard
    )
    
    # Data collator
    data_collator = DataCollatorForLanguageModeling(
        tokenizer=tokenizer,
        mlm=False,  # Causal LM, not masked LM
    )
    
    # Trainer
    trainer = Trainer(
        model=model,
        args=training_args,
        train_dataset=tokenized_dataset,
        data_collator=data_collator,
    )
    
    # Train
    print("\n🎓 Starting training...")
    print("=" * 60)
    trainer.train()
    
    # Save model
    print("\n💾 Saving fine-tuned model...")
    trainer.save_model()
    tokenizer.save_pretrained(OUTPUT_DIR)
    
    # Save LoRA adapter separately (optional, for easier loading)
    model.save_pretrained(OUTPUT_DIR)
    
    print(f"\n✅ Fine-tuning complete!")
    print(f"📁 Model saved to: {OUTPUT_DIR}")
    print("\n📝 Next steps:")
    print(f"   1. Update local_realtime_service.py to use: model_name = '{OUTPUT_DIR}'")
    print("   2. Restart your service")
    print("   3. Test the fine-tuned model!")

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n\n⚠️  Training interrupted by user")
    except Exception as e:
        print(f"\n\n❌ Error: {e}")
        import traceback
        traceback.print_exc()



